import json,re
from pathlib import Path
from statistics import median
root=Path(__file__).resolve().parent
schedule={"throughput":[100,500,1000,2500,5000,10000],"visitors":[100,250,500,750,1000],"history":[10000,50000,100000]}
def jsonl(p):
    return [json.loads(x) for x in p.read_text().splitlines()] if p.exists() else []
def data(folder):
    result={k:[] for k in schedule}
    for k,levels in schedule.items():
        for n in levels:
            stem=folder/f"{k}-{n}"
            if not stem.with_suffix(".json").exists(): continue
            r=json.loads(stem.with_suffix(".json").read_text())
            r["evidencePrefix"]=str(stem.relative_to(root))
            samples=jsonl(stem.with_suffix(".resources.jsonl"))
            pid=int(re.search(r'"pid":(\d+)',stem.with_suffix(".server.log").read_text())[1])
            r["resources"]={}
            for name in ("backend","driver"):
                rows=[p for s in samples for p in s["processes"] if (p["pid"]==pid)==(name=="backend")]
                if rows:
                    r["resources"][name]={"samples":len(rows),"maxObservedCpuPercent":max(p["cpuPercent"] for p in rows),
                        "maxObservedRssMiB":max(p["rssKiB"] for p in rows)/1024,"cpuTimeFirst":rows[0]["cpuTime"],"cpuTimeLast":rows[-1]["cpuTime"]}
            db=[dict((s,int(c)) for s,c in (l.split("|") for l in x["states"])) for x in jsonl(stem.with_suffix(".database.jsonl")) if not x["error"]]
            r["resources"].update(databaseSamples=len(db),maxActiveSessions=max((x.get("active",0) for x in db),default=None),
                maxDbSessions=max((sum(x.values()) for x in db),default=None), minMemoryFreePercent=min((x["freeMemoryPercent"] for x in samples),default=None),
                swapOutPagesDelta=samples[-1]["swapOut"]-samples[0]["swapOut"] if len(samples)>1 else None)
            if k=="throughput" and stem.with_suffix(".raw.json").exists():
                rows=[m for m in json.loads(stem.with_suffix(".raw.json").read_text())["messages"] if m["content"]!="warmup"]
                if rows:
                    b=rows[0]["expected"]
                    r["oneSecondBins"]=[{"second":i+1,**{name:sum(b+i*1000 <= m[field] < b+(i+1)*1000 for m in rows if m.get(field) is not None)
                                          for name,field in (("emitted","sent"),("delivered","deliveredAt"))}} for i in range(4)]
            result[k].append(r)
    return result
primary,profile=data(root),data(root/"resources-followup")
(root/"RESULTS.json").write_text(json.dumps({"commit":"f953eb334493c1f70465966ec5c0e9e250b7f227","productionServicesAccessed":False,
    "environmentFile":"environment.txt","primary":primary,"resourceFollowup":profile},indent=2)+"\n")
def fmt(x): return f"{x:,.2f}" if x is not None else "—"
def metrics(m): return " / ".join(fmt(m[k]) for k in ("p50","p95","p99")) if m else "—"
out=["""# Local scalability exploration — 2 December 2026

Application commit f953eb334493c1f70465966ec5c0e9e250b7f227. The existing compiled backend and locked dependencies ran on the Apple M5 Pro, 15 logical CPUs, 24 GiB RAM, macOS 27.2.1 (26B131), native arm64 Node.js 22.21.1 and PostgreSQL 18.6. HTTP and Socket.IO used 127.0.0.1:43519. The test origin was 127.0.0.1:43520. PostgreSQL listened on 127.0.0.1:55519. No frontend or remote service was started or accessed. Each stage used a fresh process and database. Runs were sequential and the isolated cluster was stopped afterward.

## Message throughput

| Target /s | Actual emit /s | Sent / accepted / ACKs / persisted / delivered | Delivered in 4 s | Goodput incl. drain /s | Drain ms | ACK p50 / p95 / p99 ms | Delivery p50 / p95 / p99 ms | Rejected / timeout / rate-limited |
| ---: | ---: | --- | ---: | ---: | ---: | --- | --- | --- |"""]
for r in primary["throughput"]:
    m=r["messages"]
    out.append(f"| {r['level']:,} | {fmt(r['achievedSendRate'])} | {' / '.join(f'{m[k]:,}' for k in ('sent','accepted','acks','persisted','delivered'))} | {r['deliveredDuringOffer']:,} | {fmt(r['goodputPerSecond'])} | {fmt(r['drainMs'])} | {metrics(m['ackLatencyMs'])} | {metrics(m['deliveryLatencyMs'])} | {m['rejected']} / {m['timedOut']} / {m['rateLimited']} |")
r=primary["throughput"][-1]
out.append(f"""

The highest stage used {r['joined']} authenticated visitor sockets and one operator. One-second delivery counts were {", ".join(f"{x['delivered']:,}" for x in r["oneSecondBins"])}. Goodput runs from the beginning of the offer to its end or the final delivery, whichever came later. Drain starts at the end of the actual emission window. Warm-up is excluded. This measures a four-second paced workload, including its backlog. It does not establish minute-scale sustained throughput.

## Concurrent visitors

| Visitors | Connected / joined | Socket / join failures | Handshake p50 / p95 / p99 ms | Delivery p50 / p95 / p99 ms | Reply to visitor p95 ms | Verified histories | Active work ms | Total ms |
| ---: | --- | --- | --- | --- | ---: | ---: | ---: | ---: |""")
for r in primary["visitors"]:
    m=r["messages"]; c=r["correctness"]
    out.append(f"| {r['level']:,} | {r['connections']['successful']} / {r['joined']} | {r['connectionFailures']} / {r['joinFailures']} | {metrics(r['handshakeMs'])} | {metrics(m['deliveryLatencyMs'])} | {fmt(m['operatorToVisitorMs']['p95'])} | {c['verifiedSixMessageConversations']} | {fmt(r['activeWorkMs'])} | {fmt(r['elapsedMs'])} |")
out.append("""

All visitor sockets connected concurrently and stayed open. Authentication was batched in groups of 25, with separate raw join times. All visitor flows then ran concurrently, with each visitor awaiting five sends in sequence. Authenticated operators handled at most 100 replies per socket to respect the existing event limit. The table's delivery percentile combines visitor and reply delivery to the observing operator. The reply-to-visitor column measures delivery at its destination. Identity and ascending persisted sequence were verified for every six-message conversation. Total time includes authentication, a brief observation interval, and persistence verification.

## Large conversation history

| Seed rows | Seed ms | Open/latest 50 median ms | Older 50 median ms | Midpoint median ms | Oldest 50 median ms | Send ACK ms | Send to operator ms | Mark read ms | Latest / mark read ACK bytes |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |""")
for r in primary["history"]:
    p=r["pages"]; n=r["level"]; mid=lambda key:median(x["ms"] for x in p if x["label"]==key)
    latest=next(x for x in p if x["label"]=="open/latest50"); mark=next(x for x in p if x["label"]=="mark_read")
    out.append(f"| {n:,} | {fmt(r['seedMs'])} | {fmt(mid('open/latest50'))} | {fmt(mid('older depth 50'))} | {fmt(mid(f'older depth {n//2}'))} | {fmt(mid(f'older depth {n-50}'))} | {fmt(r['sendAckMs'])} | {fmt(r['sendToOperatorMs'])} | {fmt(mark['ms'])} | {latest['bytes']:,} / {mark['bytes']:,} |")
out.append("""

Opening and latest-page retrieval use the same event. Each depth has three observations within one run after a warm-up. Database seeding and anchor lookup are outside these times. Sampled pages matched their expected contents, ascending unique sequence, correct cursor, and conversation isolation. A subsequent message persisted, appeared in the latest page and advanced the read watermark. The benchmark sampled representative pages rather than traversing all stores. ACK bytes are serialized JSON without WebSocket framing. SQL statement counts were unavailable from the unchanged Prisma logging configuration.

## Resource observations

Primary resource sampling captured startup only because each load phase finished in under five seconds. The table uses separate, instrumented follow-up runs at the highest level of each workload. CPU and RSS are sampled process-level values. PostgreSQL counts exclude the observer connection. Pool queue depth and saturation remain unverified.

| Workload | Level | Backend CPU % / RSS MiB max observed | Driver CPU % / RSS MiB max observed | DB active / total sessions max observed | Min reported free memory |
| --- | ---: | --- | --- | --- | ---: |""")
for k,rs in profile.items():
    for r in rs:
        s=r["resources"]
        proc=lambda role:" / ".join(fmt(s.get(role,{}).get(m)) for m in ("maxObservedCpuPercent","maxObservedRssMiB"))
        out.append(f"| {k} | {r['level']:,} | {proc('backend')} | {proc('driver')} | {s['maxActiveSessions']} / {s['maxDbSessions']} | {s['minMemoryFreePercent']}% |")
if profile["throughput"]:
    high=profile["throughput"][-1]
    out.append(f"\nThe instrumented top-rate follow-up delivered {high['messages']['delivered']:,} messages with a p95 of {fmt(high['messages']['deliveryLatencyMs']['p95'])} ms and goodput of {fmt(high['goodputPerSecond'])}/s. The higher latency and lower goodput reinforce that the top offered rate is not a robust throughput rating. The effect of sampling overhead cannot be separated from run-to-run variation.")
out.append("""

## Conclusions and next steps

The highest completed primary levels were the 10,000/s offer, 1,000 actively communicating visitors, and sampled pagination with 100,000 stored messages. No primary stage reported a crash, correctness failure, rate-limit response, or unexpected disconnect. The first large throughput degradation was delivery p95 at the 10,000/s stage, rising from about 1.62 ms at 5,000/s to 169.69 ms. The precise bottleneck cannot be isolated from one shared host and one primary run. Visitor delivery and completion times rose with load. Paging remained fast at the depths sampled.

The handshake limiter used the December audit's configured synthetic per-client IP buckets on loopback. Existing handshake and socket limits stayed enabled. The workload therefore does not estimate many visitors behind one IP or a single operator replying to all visitors. The load generator, database and backend competed for resources on one Mac. Existing swap allocation was already high. The guard tracked active swap-outs, free-memory percentage and per-process RSS. The first resource follow-up setup hit the Unix socket path limit before opening its database. Its logs are preserved under resources-setup-attempt.

Next steps would be multi-minute offers around the observed latency knee, repeated trials, a separate load generator, and measurement of database pool queues. Shared-IP and single-operator runs could independently quantify the existing rate-limit constraints.

## Evidence

See [REPRODUCE.md](REPRODUCE.md), [RESULTS.json](RESULTS.json), and [FILES.txt](FILES.txt). Status, per-message records, deliveries, logs and samples are grouped by workload and level. The historical audit, application source and diploma were left unchanged.
""")
(root/"REPORT.md").write_text("\n".join(out)+"\n")
