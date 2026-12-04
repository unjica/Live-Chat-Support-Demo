import json
from pathlib import Path
root=Path(__file__).resolve().parent
result=[]
for line in (root/"status.tsv").read_text().splitlines():
    config,level,status=line.split("\t")
    row={"config":config,"offeredRate":int(level) if level!="-" else None,"status":status}
    prefix=root/f"{config}-{level}"
    def read(suffix):
        f=prefix.with_suffix(suffix)
        return json.loads(f.read_text()) if f.exists() and f.stat().st_size else {}
    row["result"]=r=read(".json")
    row["containerState"]=state=read(".state.json")
    limits=prefix.with_suffix(".limits.txt")
    if limits.exists(): row["actualLimits"]=limits.read_text().splitlines()
    path=prefix.with_suffix(".cgroup.tsv")
    samples=[]
    if path.exists():
        for s in path.read_text().splitlines():
            try:
                entry=[int(v) for v in s.split("\t")]
                if len(entry)==8: samples.append(entry)
            except ValueError: pass
    if samples:
        begin=r.get("offerStartEpochMs",float("inf"))
        end=max(r.get("offerEndEpochMs",0),r.get("lastDeliveryEpochMs",0))
        w=[p for p in samples if begin<=p[0]<=end]
        if len(w)>1:
            a,b=w[0],w[-1]
            row["resources"]={"windowSamples":len(w),"sampledWindowMs":b[0]-a[0],
                "meanCpuPercentOfOneCore":(b[1]-a[1])/(b[0]-a[0])/10,
                "sampledPeakRssMiB":max(p[4] for p in w)/1024,
                "throttledPeriods":b[2]-a[2],"throttledMs":(b[3]-a[3])/1000}
        row["lifetimePeakRssMiB"]=max(p[5] for p in samples)/1024
        row["oomEvents"]=max(p[6] for p in samples)
        row["oomKills"]=max(p[7] for p in samples)
    result.append(row)
(root/"RESULTS.json").write_text(json.dumps(result,indent=2)+"\n")
def fmt(x):
    return "—" if x is None else f"{x:.2f}"
for row in result:
    r=row["result"];m=r.get("messages",{});c=r.get("correctness",{});p=m.get("deliveryLatencyMs") or {};z=row.get("resources",{})
    print("|"," | ".join(map(str,[row["config"],row["offeredRate"],fmt(r.get("achievedSendRate")),fmt(r.get("goodputPerSecond")),
          "/".join(fmt(p.get(k)) for k in ("p50","p95","p99")),fmt(r.get("drainMs")),
          f"{fmt(z.get('meanCpuPercentOfOneCore'))}/{fmt(z.get('sampledPeakRssMiB'))}",
          f"{z.get('throttledPeriods','—')}/{fmt(z.get('throttledMs'))}",row.get("oomEvents","—"),
          "/".join(str(m.get(k,"—")) for k in ("acks","persisted","delivered")),
          "/".join(str(v) for v in (c.get("missing","—"),c.get("duplicate","—"),m.get("rejected","—"),c.get("ordering","—"))),row["status"]])), "|")
