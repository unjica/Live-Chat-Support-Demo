import csv,json,math
from pathlib import Path
from statistics import median
root=Path(__file__).resolve().parent
def quant(a,p):
    return sorted(a)[math.ceil(len(a)*p)-1] if a else None
rows=[]
for line in (root/"status.tsv").read_text().splitlines():
    size,rep,variant,status=line.split("\t")
    f=f"{size}-{rep}-{variant}.json"
    r=json.loads((root/f).read_text())
    for name,p in r["phases"].items():
        a=[x["storeMs"] for x in p["times"]]
        b=[x["domMs"] for x in p["times"] if x["domMs"] is not None]
        rows.append(dict(size=int(size),rep=int(rep),variant=variant,status=int(status),evidence=f,phase=name,correct=r.get("correct",False),
            store_p50_ms=quant(a,.5),store_p95_ms=quant(a,.95),store_p99_ms=quant(a,.99),
            dom_p50_ms=quant(b,.5),dom_p95_ms=quant(b,.95),dom_p99_ms=quant(b,.99),dom_samples=len(b),
            script_cpu_ms=p["scriptCpuMs"],main_thread_task_ms=p["taskMs"],heap_before_bytes=p["heapBefore"],
            heap_after_bytes=p["heapAfter"],heap_change_bytes=p["heapAfter"]-p["heapBefore"],
            root_commits=p["reactCommits"],store_updates=p["updates"],long_tasks=len(p["longTasks"]),
            long_task_total_ms=sum(e["duration"] for e in p["longTasks"]),
            blocking_excess_ms=sum(max(0,e["duration"]-50) for e in p["longTasks"])))
med=[]
for key in dict.fromkeys((r["size"],r["variant"],r["phase"]) for r in rows):
    clean=[r for r in rows if (r["size"],r["variant"],r["phase"])==key and r["correct"]]
    if clean:
        med.append(dict(zip(("size","variant","phase"),key),runs=len(clean),**{
          k:median(vals) for k in clean[0] if k not in ("size","rep","variant","phase","status","correct")
          and (vals:=[r[k] for r in clean if isinstance(r[k],(float,int))])}))
for n,data in (("individual-runs",rows),("run-medians",med)):
    if data:
        with (root/(n+".csv")).open("w",newline="") as f:
            writer=csv.DictWriter(f,list(dict.fromkeys(k for r in data for k in r)))
            writer.writeheader();writer.writerows(data)
(root/"RESULTS.json").write_text(json.dumps({"runs":rows,"medians":med},indent=2)+"\n")
for r in med:
    if r["phase"] in ("append","duplicate_ack"):
        print(*[r.get(k) for k in ("size","variant","phase","runs","store_p95_ms","dom_p95_ms","script_cpu_ms","root_commits","store_updates","long_tasks")],sep="\t")
