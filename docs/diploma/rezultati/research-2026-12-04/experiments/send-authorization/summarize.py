import csv
import json
from pathlib import Path
from statistics import median

root = Path(__file__).resolve().parent
runs = []
for line in (root / "status.tsv").read_text().splitlines():
    size, rate, repetition, version, status = line.split("\t")
    stem = root / f"{size}-{rate}-{repetition}-{version}"
    def path(suffix):
        return stem.with_suffix(suffix)
    if not path(".json").exists():
        runs.append(dict(size=size, rate=int(rate), repetition=int(repetition), version=version, exit_code=int(status), evidence=stem.name))
        continue
    r = json.loads(path(".json").read_text())
    c = r.get("correctness", {})
    m = r.get("messages", {})
    delivery = m.get("deliveryLatencyMs") or {}
    points = []
    for sample in path(".cgroup.tsv").read_text().splitlines():
        try:
            values = [int(x) for x in sample.split("\t")]
        except ValueError:
            continue
        if len(values) == 8: points.append(values)
    start = r.get("offerStartEpochMs", float("inf"))
    end = max(r.get("offerEndEpochMs", 0),r.get("lastDeliveryEpochMs", 0))
    window = [s for s in points if start <= s[0] <= end]
    a, b = (window[0], window[-1]) if len(window)>1 else ([0]*8,[0]*8)
    row = dict(size=size,rate=int(rate),repetition=int(repetition),version=version,exit_code=int(status),evidence=stem.name,
        sql_per_accepted=r.get("sqlStatementsPerAccepted"),emit_per_s=r.get("achievedSendRate"),goodput_per_s=r.get("goodputPerSecond"),
        delivery_p50_ms=delivery.get("p50"),delivery_p95_ms=delivery.get("p95"),delivery_p99_ms=delivery.get("p99"),drain_ms=r.get("drainMs"),
        mean_cpu_pct=(b[1]-a[1])/(b[0]-a[0])/10 if b[0]>a[0] else None,
        peak_sampled_rss_mib=max((s[4] for s in window), default=0)/1024 if window else None,
        throttled_periods=b[2]-a[2] if b[0]>a[0] else None, throttled_ms=(b[3]-a[3])/1000 if b[0]>a[0] else None,
        oom_events=max((s[6] for s in points), default=None),oom_kills=max((s[7] for s in points), default=None),
        accepted=m.get("accepted"),acknowledged=m.get("acks"),persisted=m.get("persisted"),delivered=m.get("delivered"),
        missing=c.get("missing"),duplicate=c.get("duplicate"),rejected=m.get("rejected"),out_of_order=c.get("ordering"),
        cross=c.get("cross"),mismatches=c.get("mismatches"),rate_limited=m.get("rateLimited"),timed_out=m.get("timedOut"),
        disconnects=r.get("unexpectedDisconnects"),failure=r.get("failure"))
    runs.append(row)
metrics = ("sql_per_accepted","emit_per_s","goodput_per_s","delivery_p50_ms","delivery_p95_ms","delivery_p99_ms",
           "drain_ms","mean_cpu_pct","peak_sampled_rss_mib","throttled_periods","throttled_ms")
medians = []
for size,rate in dict.fromkeys((r["size"],r["rate"]) for r in runs):
    for version in ("baseline","optimized"):
        group = [r for r in runs if (r["size"],r["rate"],r["version"])==(size,rate,version) and r["exit_code"]==0]
        if not group: continue
        medians.append(dict(size=size,rate=rate,version=version,runs=len(group), **{
            m:median(r[m] for r in group if r.get(m) is not None) for m in metrics if any(r.get(m) is not None for r in group)
        }))
for name,rows in [("individual-runs",runs),("run-medians",medians)]:
    if rows:
        with (root/f"{name}.csv").open("w", newline="") as stream:
            writer=csv.DictWriter(stream,list(dict.fromkeys(k for r in rows for k in r)))
            writer.writeheader()
            writer.writerows(rows)
(root/"RESULTS.json").write_text(json.dumps({"runs":runs,"medians":medians},indent=2)+"\n")
def fmt(x):
    return "—" if x is None else f"{x:,.2f}"
headers = [
    "| Size | Offered /s | Rep | Version | SQL / accepted | Emit /s | Goodput /s | Delivery p50 / p95 / p99 ms | Drain ms | CPU % / RSS MiB | Throttled periods / ms |",
    "| --- | ---: | ---: | --- | ---: | ---: | ---: | --- | ---: | --- | --- |"]
def table(rows):
    return "\n".join(headers+[
        "| "+" | ".join([r["size"], str(r["rate"]), str(r.get("repetition","—")), r["version"], fmt(r.get("sql_per_accepted")),
                        fmt(r.get("emit_per_s")), fmt(r.get("goodput_per_s")),
                        " / ".join(fmt(r.get("delivery_"+p+"_ms")) for p in ("p50","p95","p99")),fmt(r.get("drain_ms")),
                        " / ".join(fmt(r.get(m)) for m in ("mean_cpu_pct","peak_sampled_rss_mib")),
                        " / ".join(fmt(r.get(m)) for m in ("throttled_periods","throttled_ms"))])+" |" for r in rows])
(root/"TABLES.md").write_text("# Send authorization benchmark\n\n## Individual runs in execution order\n\n"+table(runs)+
    "\n\n## Medians across runs\n\n"+table(medians)+"\n")
print(table(medians))
