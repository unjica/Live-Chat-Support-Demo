import csv
import json
import math
import re
import statistics
from collections import Counter, defaultdict
from pathlib import Path

root = Path(__file__).resolve().parent

def write(name, records, *, emit_json=True):
    if not records:
        return
    fields = list(dict.fromkeys(k for row in records for k in row))
    with (root / f"{name}.csv").open("w", newline="") as out:
        writer = csv.DictWriter(out, fields)
        writer.writeheader()
        writer.writerows(records)
    if emit_json:
        (root / f"{name}.json").write_text(json.dumps(records, indent=2) + "\n")

def stats(values):
    values = sorted(values)
    quantile = lambda p: values[math.ceil(p * len(values)) - 1]
    return dict(n=len(values), p50=quantile(.5), p95=quantile(.95),
                p99=quantile(.99), mean=statistics.mean(values), maximum=values[-1])

samples = []
for file in sorted(root.glob("controlled-measure-*.jsonl")):
    rep = int(file.stem.rsplit("-", 1)[1])
    for seq, line in enumerate(file.read_text().splitlines(), 1):
        try:
            row = json.loads(line)
        except json.JSONDecodeError:
            continue
        if row["kind"] not in ("open", "live"):
            continue
        base = dict(source=file.name, record=seq, repetition=rep, size=row["size"],
                    variant=row["variant"], workflow=row["kind"], warmup=row["warmup"])
        def sample(metric, value):
            if value is not None:
                samples.append(dict(base, metric=metric, value=value))
        sample("workflow_ms", row["total"])
        sample("delivery_ms", row.get("deliveryMs"))
        sample("delivery_bytes", row.get("deliveryBytes"))
        ack_bytes = 0
        for operation in ("history", "read", "send"):
            part = row.get(operation)
            if part:
                ack_bytes += part["bytes"]
                sample(f"{operation}_ack_ms", part["ms"])
                sample(f"{operation}_ack_bytes", part["bytes"])
                sample(f"{operation}_history_rows", part["historyRows"])
                sample("combined_read_inside_server_ms", part["embeddedReadMs"])
        sample("workflow_ack_bytes", ack_bytes)
        if row["kind"] == "open" and row.get("read") is None:
            sample("combined_history_read_ack_ms", row["history"]["ms"])
        if row["kind"] == "live" and row["variant"] == "A":
            sample("combined_history_read_ack_ms", row["read"]["ms"])
write("controlled-samples", samples, emit_json=False)

keys = ("size", "variant", "workflow", "metric")
groups = defaultdict(list)
for row in samples:
    if not row["warmup"]:
        groups[tuple(row[k] for k in (*keys, "repetition"))].append(row["value"])
runs = [dict(zip((*keys,"repetition"), key), **stats(values)) for key, values in sorted(groups.items())]
write("controlled-run-summary", runs)
categories = defaultdict(list)
for row in runs:
    categories[tuple(row[k] for k in keys)].append(row)

summary = []
for key, rows in sorted(categories.items()):
    item = dict(zip(keys, key), repetitions=len(rows), samples=sum(r["n"] for r in rows))
    for k in ("p50", "p95", "p99", "mean", "maximum"):
        values = [r[k] for r in rows]
        item[f"median_run_{k}"] = statistics.median(values)
        item[f"min_run_{k}"] = min(values)
        item[f"max_run_{k}"] = max(values)
    summary.append(item)
write("controlled-summary", summary)

comparisons = []
for size, _, workflow, metric in sorted(categories):
    for first, second in ("AB","BC","AC"):
        left = {r["repetition"]:r for r in categories.get((size,first,workflow,metric),[])}
        right = {r["repetition"]:r for r in categories.get((size,second,workflow,metric),[])}
        reps = sorted(left.keys() & right.keys())
        if not reps:
            continue
        for statistic in ("p50","p95","p99","mean","maximum"):
            x = statistics.median(left[r][statistic] for r in reps)
            y = statistics.median(right[r][statistic] for r in reps)
            item = dict(size=size, workflow=workflow, metric=metric, comparison=first+second, statistic=statistic,
                        paired_repetitions=len(reps), first=x, second=y, delta=y-x, percent=(y-x)*100/x if x else None)
            if item not in comparisons:
                comparisons.append(item)
write("controlled-comparisons", comparisons)

rows = []
for label in ("historical","original"):
    for path in sorted(root.glob(f"{label}-*-*.json")):
        if not re.fullmatch(r".+-\d+\.json",path.name):
            continue
        try:
            values = json.loads(path.read_text())
        except json.JSONDecodeError:
            continue
        if "latency_ms" not in values:
            continue
        _, ref, repeat = path.stem.split("-")
        for measurement, sample in values["latency_ms"].items():
            rows.append(dict(label=label, revision=ref, repetition=int(repeat), metric=measurement, **sample))
write("historical-and-original-summary", rows)

profiles = []
for path in sorted(root.glob("controlled-profile-*.server.log")):
    _, _, size, variant, _ = path.name.split("-")
    lines = [line.partition("prisma:query ")[2] for line in path.read_text().splitlines() if "prisma:query " in line]
    counts = Counter(re.sub(r"\s+", " ", line).strip() for line in lines)
    profiles.extend(dict(size=int(size), variant=variant, count=count, statement=statement)
                    for statement, count in sorted(counts.items()))
write("controlled-sql-profile", profiles)

traversals = []
for path in sorted(root.glob("controlled-profile-*.jsonl")):
    waited = 0
    throttle_count = 0
    for line in path.read_text().splitlines():
        row = json.loads(line)
        if row["kind"] == "throttle":
            waited += row["waited"]
            throttle_count += 1
        if row["kind"] == "full-traversal":
            pages = row["pages"]
            traversals.append(dict(size=row["size"], variant=row["variant"], recovered=row["verifiedRows"],
                     pages=len(pages), elapsed_ms=row["elapsed"], wait_ms=waited, rate_limits=throttle_count,
                     active_ack_ms=sum(p["ms"] for p in pages), history_db_rows=sum(p["historyRows"] for p in pages),
                     ack_bytes=sum(p["bytes"] for p in pages), source=path.name))
write("full-traversal-profile",traversals)

sizes = (5,50,500,5000,10000)
lookup = {(r["size"], r["variant"], r["workflow"],r["metric"]):r for r in summary}
def values(size, flow, metric="workflow_ms", field="median_run_p95"):
    return [lookup.get((size,v,flow,metric),{}).get(field) for v in "ABC"]
def change(x,y):
    return f"{y-x:+.2f} ({(y-x)*100/x:+.1f}%)" if x else "undefined"
def f(x):
    return "pending" if x is None else f"{x:.2f}"
table = ["# Measured results", "", "Latency values are milliseconds. Each primary p95 is the median of six run-level nearest-rank p95 values.", ""]
for flow in ("open","live"):
    table += [f"## {flow.capitalize()} workflow p95", "", "| Seed messages | A | B | C | A→B delta | B→C delta | A→C delta |",
              "| ---: | ---: | ---: | ---: | ---: | ---: | ---: |"]
    for size in sizes:
        a,b,c = values(size,flow)
        if None not in (a,b,c):
            table.append(f"| {size:,} | {a:.2f} | {b:.2f} | {c:.2f} | {change(a,b)} | {change(b,c)} | {change(a,c)} |")
    table.append("")
table += ["## Individual operation p95", "",
    "A embeds the read operation in a combined ACK. B and C measure it separately. The A embedded read duration is available in raw data and CSV with a server-side boundary.", "",
    "| Seed messages | A live combined ACK | B live read ACK | C live read ACK | A / B / C delivery | B / C opening history ACK |",
    "| ---: | ---: | ---: | ---: | ---: | ---: |"]
for size in sizes:
    read = values(size,"live","read_ack_ms")
    delivery = values(size,"live","delivery_ms")
    history = values(size,"open","history_ack_ms")[1:]
    table.append(f"| {size:,} | {' | '.join(map(f,read))} | {' / '.join(map(f,delivery))} | {' / '.join(map(f,history))} |")
table += ["","## SQL and payload profile", "",
    "Queries observed in the separate Prisma log profile. A full history selection with a read uses six data statements and two transaction statements. A separate history selection uses two data statements. A separate read uses four data statements plus BEGIN/COMMIT. A visitor send adds two data statements. The non-history return rows in the normal case are one per history authorization, three per read, and two per send. The UPDATE writes one row and returns a count. These totals exclude connection setup, health, profiling-only queries, and unrelated application notifications.", "",
    "| Workflow | A SQL incl. BEGIN/COMMIT | B SQL incl. BEGIN/COMMIT | C SQL incl. BEGIN/COMMIT |",
    "| --- | ---: | ---: | ---: |",
    "| Initial history and read | 8 | 8 | 8 |",
    "| Live send and new read | 10 | 8 | 8 |", "",
    "| Seed messages | A / B / C initial history rows | A / B / C opening ACK bytes | A / B / C live ACK bytes (median run p50) |",
    "| ---: | ---: | ---: | ---: |"]
for size in sizes:
    opening_bytes = values(size,"open","workflow_ack_bytes","median_run_p50")
    live_bytes = values(size,"live","workflow_ack_bytes","median_run_p50")
    page = min(size,51)
    fmt = lambda seq: ' / '.join(f"{round(n):,}" if n is not None else "pending" for n in seq)
    table.append(f"| {size:,} | {fmt([size,size,page])} | {fmt(opening_bytes)} | {fmt(live_bytes)} |")
table.extend(["","## Exhaustive history traversal profile", "",
    "Single instrumented traversal per size and variant after 32 live messages. Elapsed time includes real waits and local merging. Active ACK time sums successful request latencies only.", "",
    "| Seed messages | Variant | Pages | Rows returned incl. lookahead | ACK bytes | Active ACK ms | Rate-limit wait ms | Elapsed ms |",
    "| ---: | --- | ---: | ---: | ---: | ---: | ---: | ---: |"])
for r in sorted(traversals,key=lambda r:(r["size"],r["variant"])):
    table.append("| {size:,} | {variant} | {pages} | {history_db_rows:,} | {ack_bytes:,} | {active_ack_ms:.2f} | {wait_ms:.2f} | {elapsed_ms:.2f} |".format(**r))
table.extend(["","## Historical replay and final original workload", "",
    "| Series | Revision | Runs | Visitor to operator p95, median [min, max] | Operator to visitor p95, median [min, max] |",
    "| --- | --- | ---: | --- | --- |"])
for label,rev in (("historical","1114039"),("historical","f7e5c08"),("original","final")):
    group = [r for r in rows if r["label"]==label and r["revision"]==rev]
    def ranges(metric):
        v = [r["p95"] for r in group if r["metric"]==metric]
        return f"{statistics.median(v):.2f} [{min(v):.2f}, {max(v):.2f}]" if v else "pending"
    table.append(f"| {label} | {rev} | {len(group)//3} | {ranges('visitor_to_operator')} | {ranges('operator_to_visitor')} |")
table.extend(["","All variants, sizes and primary operation samples, including warm-ups and outliers, are in [controlled-samples.csv](controlled-samples.csv). "
    "See [controlled-run-summary.csv](controlled-run-summary.csv) for run-level p50/p95/p99/mean/max and [controlled-comparisons.csv](controlled-comparisons.csv) for all absolute and percentage pairwise deltas. "
    "Profiles and rate-limit waits are retained separately."])
(root/"MEASURED-RESULTS.md").write_text("\n".join(table)+"\n")

exhaustive = []
for path in sorted(root.glob("controlled-traversal-*.jsonl")):
    rep = int(path.stem.rsplit("-",1)[1])
    waited = 0
    throttles = 0
    for line in path.read_text().splitlines():
        try:
            row = json.loads(line)
        except json.JSONDecodeError:
            continue
        if row["kind"] == "throttle":
            waited += row["waited"]
            throttles += 1
        if row["kind"] == "full-traversal":
            pages = row["pages"]
            separate = row.get("read") or {}
            exhaustive.append(dict(size=row["size"],variant=row["variant"],repetition=rep,
                elapsed_ms=row["elapsed"],wait_ms=waited,throttles=throttles,pages=len(pages),
                history_rows=sum(p["historyRows"] for p in pages),verified_rows=row["verifiedRows"],
                ack_bytes=sum(p["bytes"] for p in pages)+separate.get("bytes",0),
                active_ack_ms=sum(p["ms"] for p in pages)+separate.get("ms",0),source=path.name))
write("exhaustive-traversal",exhaustive)
traversal_comparisons = []
traversal_table = ["","## Repeated exhaustive workflow", "",
    "Cold read watermark after a history warm-up. Elapsed includes required throttling and page merging, and active ACK sums successful calls only.", "",
    "| Seed messages | Variant | Runs | History pages | Median active ACK ms | Median wait ms | Median elapsed ms [min, max] |",
    "| ---: | --- | ---: | ---: | ---: | ---: | --- |"]
for size in sizes:
    groups = {v: {r["repetition"]:r for r in exhaustive if r["size"]==size and r["variant"]==v} for v in "ABC"}
    for v,group in groups.items():
        if not group:
            continue
        values = list(group.values())
        median = lambda k:statistics.median(r[k] for r in values)
        elapsed = [r["elapsed_ms"] for r in values]
        traversal_table.append(f"| {size:,} | {v} | {len(values)} | {median('pages'):.0f} | {median('active_ack_ms'):.2f} | {median('wait_ms'):.2f} | {median('elapsed_ms'):.2f} [{min(elapsed):.2f}, {max(elapsed):.2f}] |")
    for first,second in ("AB","BC","AC"):
        reps = groups[first].keys() & groups[second].keys()
        if not reps:
            continue
        for metric in ("elapsed_ms","active_ack_ms","wait_ms","pages","history_rows","ack_bytes"):
            x = statistics.median(groups[first][r][metric] for r in reps)
            y = statistics.median(groups[second][r][metric] for r in reps)
            traversal_comparisons.append(dict(size=size,comparison=first+second,metric=metric,paired_repetitions=len(reps),
                first=x,second=y,delta=y-x,percent=(y-x)*100/x if x else None))
write("exhaustive-traversal-comparisons",traversal_comparisons)

strong = []
for path in sorted(root.glob("strengthened-final-*.json")):
    if not re.fullmatch(r"strengthened-final-\d+\.json",path.name):
        continue
    try:
        sample = json.loads(path.read_text())
    except json.JSONDecodeError:
        continue
    run = int(path.stem.rsplit("-",1)[1])
    strong.append(dict(run=run,conversations=len(sample["ids"]),visitor_sends=len(sample["sends"]),
                       operator_replies=len(sample["replies"]),operator_deliveries=len(sample["operatorMessages"]),
                       histories=len(sample["histories"]),**{
                          f"{metric}_{field}":value for metric,samples in sample["latency"].items()
                          for field,value in stats(samples).items()}))
write("strengthened-summary",strong)
table.extend(traversal_table)
(root/"MEASURED-RESULTS.md").write_text("\n".join(table)+"\n")

resources = []
for path in sorted(root.glob("controlled-measure-*.server-resources")):
    _, _, size, variant, rep = path.stem.split("-")
    output = path.read_text().splitlines()
    if len(output) < 2:
        continue
    pid, cpu, rss, tot = output[1].split()
    mins,secs = tot.split(":")
    stderr = path.with_suffix(".stderr").read_text()
    user = re.search(r"^user ([\d.]+)$", stderr, re.M)
    system = re.search(r"^sys ([\d.]+)$", stderr, re.M)
    memory = re.search(r"^\s*(\d+)\s+maximum resident set size$", stderr, re.M)
    resources.append(dict(size=int(size),variant=variant,repetition=int(rep),backend_pid=int(pid),
        backend_pc_cpu_snapshot=float(cpu),backend_rss_kib_snapshot=int(rss),backend_cpu_seconds=int(mins)*60+float(secs),
        driver_user_seconds=float(user[1]) if user else None,
        driver_system_seconds=float(system[1]) if system else None,
        driver_peak_rss_bytes=int(memory[1]) if memory else None,
        source=path.name))
write("controlled-process-resources",resources)
resource_rows = []
for size in sizes:
    for variant in "ABC":
        group = [r for r in resources if r["size"]==size and r["variant"]==variant]
        if not group:
            continue
        row = dict(size=size,variant=variant,repetitions=len(group))
        for key in ("backend_rss_kib_snapshot","backend_cpu_seconds","driver_peak_rss_bytes","driver_user_seconds","driver_system_seconds"):
            vals = [r[key] for r in group if r[key] is not None]
            if vals:
                row[f"median_{key}"]=statistics.median(vals)
                row[f"min_{key}"]=min(vals)
                row[f"max_{key}"]=max(vals)
        resource_rows.append(row)
write("controlled-resource-summary",resource_rows)
table.extend(["","## Process resource measurements","",
    "Values below are medians for the 10,000-message primary runs. CPU time is cumulative per backend process. RSS is a post-run backend snapshot, not a peak. Driver peak includes seeding, serialization and observation.", "",
    "| Variant | Backend CPU seconds | Backend snapshot RSS MiB | Driver peak RSS MiB |",
    "| --- | ---: | ---: | ---: |"])
for r in resource_rows:
    if r["size"]==10000:
        table.append(f"| {r['variant']} | {r['median_backend_cpu_seconds']:.2f} | {r['median_backend_rss_kib_snapshot']/1024:.1f} | {r['median_driver_peak_rss_bytes']/1024**2:.1f} |")
(root/"MEASURED-RESULTS.md").write_text("\n".join(table)+"\n")
