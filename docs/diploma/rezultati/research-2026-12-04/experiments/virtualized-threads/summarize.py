import csv,json,math
from pathlib import Path
from statistics import median
root=Path(__file__).resolve().parent
def percentile(values,p):
    return sorted(values)[math.ceil(len(values)*p)-1] if values else None
runs=[]
for line in (root/"status.tsv").read_text().splitlines():
    n,rep,variant,status=line.split("\t")
    file=f"{n}-{rep}-{variant}.json"
    r=json.loads((root/file).read_text())
    for role,x in r["interfaces"].items():
        row=dict(size=int(n),rep=int(rep),variant=variant,role=role,correct=r.get("correct",False),evidence=file,
                 chromium=r["chromium"],message_nodes=x["mounted"]["messageCount"],dom_nodes=x["mounted"]["domNodes"],
                 initial_ms=x["initializedMs"],script_cpu_ms=x["scriptCpuMs"],main_thread_ms=x["taskMs"],
                 heap_before_bytes=x["heapBefore"],heap_after_bytes=x["heapAfter"],
                 offscreen_store_ms=x["offscreenStoreMs"],offscreen_mounted=x["offscreenMounted"],
                 offscreen_scroll_px=x["offscreenScrollDelta"],prepend_store_ms=x["prependStoreMs"],
                 prepend_frame_ms=x["prependMs"],prepend_anchor_px=x["anchorShiftPx"],
                 long_tasks=len(x["longTasks"]),long_task_ms=sum(v["duration"] for v in x["longTasks"]))
        for p in (50,95,99):
            row[f"dispatch_dom_p{p}_ms"]=percentile([v["domMs"] for v in x["live"] if v["domMs"] is not None],p/100)
            row[f"store_p{p}_ms"]=percentile([v["storeMs"] for v in x["live"]],p/100)
            row[f"scroll_frame_p{p}_ms"]=percentile(x["scrollFrames"],p/100)
        runs.append(row)
med=[]
for key in dict.fromkeys((r["size"],r["variant"],r["role"]) for r in runs):
    group=[r for r in runs if (r["size"],r["variant"],r["role"])==key and r["correct"]]
    if group:
        med.append(dict(zip(("size","variant","role"),key),runs=len(group),**{
            k:median(vals) for k in group[0] if k not in ("size","rep","variant","role","correct")
            and (vals:=[r[k] for r in group if isinstance(r[k],(int,float)) and not isinstance(r[k],bool)])}))
for name,rows in [("individual-runs",runs),("run-medians",med)]:
    if rows:
        with (root/f"{name}.csv").open("w",newline="") as stream:
            writer=csv.DictWriter(stream,list(dict.fromkeys(k for r in rows for k in r)))
            writer.writeheader();writer.writerows(rows)
(root/"RESULTS.json").write_text(json.dumps({"runs":runs,"medians":med},indent=2)+"\n")
for r in med:
    print(*[r.get(k) for k in ("size","role","variant","runs","message_nodes","dom_nodes","initial_ms","dispatch_dom_p95_ms",
        "script_cpu_ms","heap_after_bytes","long_tasks","prepend_frame_ms","scroll_frame_p95_ms","store_p95_ms")],sep="\t")
