import csv,json,math
from pathlib import Path
from statistics import median
root=Path(__file__).resolve().parent
def percentile(a,p):
    return sorted(a)[math.ceil(len(a)*p)-1] if a else None
runs=[]
for line in (root/"status.tsv").read_text().splitlines():
    size,rep,variant,status=line.split("\t")
    stem=root/f"{size}-{rep}-{variant}"
    r=json.loads(stem.with_suffix(".json").read_text())
    server=[]
    for ln in stem.with_suffix(".server.log").read_text().splitlines():
        try:
            row=json.loads(ln)
            if row.get("probe"): server.append(row)
        except (ValueError,AttributeError):pass
    measured={s["id"]:s for s in server if s["probe"]=="cleanup"}
    assert r["correct"] and status=="0" and len(measured)==len(r["handshakes"])
    assert all(measured[h["id"]]["ok"]==h["expected"]==h["accepted"] for h in r["handshakes"])
    a,b=r["startEpochMs"],r["endEpochMs"]
    samples=[]
    for ln in stem.with_suffix(".cgroup.tsv").read_text().splitlines():
        try:
            v=[int(x) for x in ln.split("\t")]
            if len(v)==8:samples.append(v)
        except ValueError:pass
    before=[v for v in samples if v[0]<=a]
    after=[v for v in samples if v[0]>=b]
    cpu=rss=None
    if before and after:
        left,right=before[-1],after[0]
        cpu=(right[1]-left[1])/1000
        rss=max(v[4] for v in samples if left[0]<=v[0]<=right[0])/1024
    loop=max((s["maxMs"] for s in server if s["probe"]=="loop" and a<=s["epochMs"]<=b and s["samples"]),default=None)
    for label in ("all","steady","accepted","rejected","first_expiry_boundary","second_expiry_boundary","reconnect_after_expiry"):
        subset=[h for h in r["handshakes"] if label=="all" or h["label"]==label
            or label=="accepted" and h["accepted"] or label=="rejected" and not h["accepted"]]
        durations=[measured[h["id"]]["cleanupNs"]/1000 for h in subset]
        handshake=[h["latencyMs"] for h in subset]
        row=dict(size=int(size),rep=int(rep),variant=variant,phase=label,accepted=sum(h["accepted"] for h in subset),
            rejected=sum(not h["accepted"] for h in subset),inspected=sum(measured[h["id"]]["inspected"] for h in subset),
            removed=sum(measured[h["id"]]["removed"] for h in subset))
        for p in (50,95,99):
            row[f"cleanup_p{p}_us"]=percentile(durations,p/100)
            row[f"handshake_p{p}_ms"]=percentile(handshake,p/100)
        if label=="all": row.update(cpu_ms=cpu,rss_mib=rss,event_loop_max_ms=loop)
        runs.append(row)
med=[]
for key in dict.fromkeys((r["size"],r["variant"],r["phase"]) for r in runs):
    group=[r for r in runs if (r["size"],r["variant"],r["phase"])==key]
    med.append(dict(zip(("size","variant","phase"),key),runs=len(group),**{
        k:median(vals) for k in group[0] if k not in ("size","rep","variant","phase")
        and (vals:=[r[k] for r in group if isinstance(r.get(k),(float,int))])}))
for n,data in (("individual-runs",runs),("run-medians",med)):
    with (root/(n+".csv")).open("w",newline="") as stream:
        writer=csv.DictWriter(stream,list(dict.fromkeys(k for r in data for k in r)))
        writer.writeheader();writer.writerows(data)
(root/"RESULTS.json").write_text(json.dumps({"runs":runs,"medians":med},indent=2)+"\n")
for r in med:
    if r["phase"] in ("all","steady","first_expiry_boundary","second_expiry_boundary"):
        print(*[r.get(k) for k in ("size","variant","phase","runs","cleanup_p50_us","cleanup_p95_us","cleanup_p99_us","handshake_p95_ms","cpu_ms","rss_mib","event_loop_max_ms","inspected","removed","accepted","rejected")],sep="\t")
