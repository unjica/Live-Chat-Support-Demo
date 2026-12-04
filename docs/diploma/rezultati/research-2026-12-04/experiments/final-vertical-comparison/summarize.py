import csv
import json
import math
from pathlib import Path
from statistics import median

root = Path(__file__).resolve().parent
rank = {"XS": 1, "S": 2, "M": 4, "L": 8}


def read_json(path, default):
    return json.loads(path.read_text()) if path.exists() and path.stat().st_size else default


def samples(path, parse):
    result = []
    if path.exists():
        for line in path.read_text().splitlines():
            try:
                value = parse(line)
            except ValueError:
                continue
            if value is not None:
                result.append(value)
    return result


def percentile(values, p):
    return sorted(values)[math.ceil(len(values) * p) - 1] if values else None


def resource_stats(prefix, begin, end, bracket=False):
    if begin is None or end is None:
        return {}
    probes = samples(prefix.with_suffix(".server.log"), json.loads)
    loop = [p for p in probes if isinstance(p, dict) and p.get("probe") == "loop"
            and begin <= p["epochMs"] <= end and p["samples"]]
    result = {"loop_window_p95_max_ms": max((p["p95Ms"] for p in loop), default=None),
              "loop_max_ms": max((p["maxMs"] for p in loop), default=None), "loop_windows": len(loop)}
    cg = [s for s in samples(prefix.with_suffix(".cgroup.tsv"), lambda s: list(map(int, s.split("\t")))) if len(s) == 8]
    result["oom_events"] = max((s[6] for s in cg), default=None)
    result["oom_kills"] = max((s[7] for s in cg), default=None)
    if bracket:
        left = [s for s in cg if s[0] <= begin]
        right = [s for s in cg if s[0] >= end]
        window = [s for s in cg if left and right and left[-1][0] <= s[0] <= right[0][0]]
    else:
        window = [s for s in cg if begin <= s[0] <= end]
    if len(window) > 1:
        a, b = window[0], window[-1]
        result.update(sample_count=len(window), sample_ms=b[0]-a[0], cpu_ms=(b[1]-a[1])/1000,
                      cpu_pct_one_core=(b[1]-a[1])/(b[0]-a[0])/10,
                      rss_mib=max(s[4] for s in window)/1024,
                      throttle_periods=b[2]-a[2], throttled_ms=(b[3]-a[3])/1000)
    return result


runs = []
for line in (root/"status.tsv").read_text().splitlines():
    config, point, rep, version, status = line.split("\t")
    prefix = root/f"{config}-{point}-{rep}-{version}"
    raw = read_json(prefix.with_suffix(".json"), {})
    state = read_json(prefix.with_suffix(".state.json"), {})
    row = dict(config=config, point=point, rep=int(rep), version=version, exit_code=int(status),
               evidence=prefix.name, oom_killed=state.get("OOMKilled"), failure=raw.get("failure") or raw.get("error"))
    if point == "join":
        row["failed_checks"] = sum(not (c["listCorrect"] and c["presenceCorrect"]) for c in raw.get("checks", []))
        row["connection_failures"] = len(raw.get("failures", []))
        for phase, info in raw.get("phases", {}).items():
            clients = [m for m in raw["clients"] if m["phase"] == phase and "joinMs" in m and not m.get("error")]
            wire = raw["wire"].get(phase, {})
            stats = resource_stats(prefix, info["startEpochMs"], info["endEpochMs"], bracket=True)
            stats.update(duration_ms=info["endEpochMs"] - info["startEpochMs"], successful=len(clients),
                         sql_calls=sum(s["calls"] for s in info["statements"]),
                         bytes=sum(v["bytes"] for v in wire.values()),
                         delivered_events=sum(v["packets"] for k, v in wire.items() if k.endswith("_event")))
            for name in ("joinMs", "totalMs"):
                for q in (50, 95, 99):
                    stats[f"{name}_p{q}"] = percentile([m[name] for m in clients if name in m], q/100)
            row.update({f"{phase}_{key}": value for key, value in stats.items()})
    else:
        row["offered_rate"] = int(point)
        m, c = raw.get("messages", {}), raw.get("correctness", {})
        for key in ("accepted", "acks", "persisted", "delivered", "rejected", "rateLimited", "timedOut", "sent"):
            row[key] = m.get(key)
        for key in ("missing", "duplicate", "cross", "ordering", "mismatches"):
            row[key] = c.get(key)
        for q in (50, 95, 99):
            row[f"delivery_p{q}_ms"] = (m.get("deliveryLatencyMs") or {}).get(f"p{q}")
        for key in ("achievedSendRate", "goodputPerSecond", "drainMs", "plannedMessages", "sqlStatementsPerAccepted"):
            row[key] = raw.get(key)
        if "sql" in raw:
            row["sql_calls"] = sum(s["calls"] for s in raw["sql"])
        if "deliveredDuringOffer" in raw:
            row["backlog_at_four_seconds"] = raw["messagesEmittedInTargetWindow"] - raw["deliveredDuringOffer"]
        row.update(resource_stats(prefix, raw.get("offerStartEpochMs"),
                                  max(raw.get("offerEndEpochMs", 0), raw.get("lastDeliveryEpochMs", 0))))
    runs.append(row)

medians = []
for config, point, version in dict.fromkeys((r["config"], r["point"], r["version"]) for r in runs):
    attempted = [r for r in runs if (r["config"], r["point"], r["version"]) == (config, point, version)]
    group = [r for r in attempted if r["exit_code"] == 0]
    row = dict(config=config, point=point, version=version, attempted=len(attempted), completed=len(group))
    for k in dict.fromkeys(k for r in group for k in r):
        if k not in ("exit_code", "offered_rate", "rep"):
            values = [r[k] for r in group if type(r.get(k)) in (int, float)]
            if values:
                row[k] = median(values)
    medians.append(row)

matched = []
for baseline in medians:
    if baseline["version"] != "baseline":
        continue
    optimized = next((r for r in medians if r["version"] == "optimized"
                      and (r["config"], r["point"]) == (baseline["config"], baseline["point"])), None)
    if optimized is None:
        continue
    keys = [k for k in baseline.keys() & optimized.keys()
            if k not in ("attempted", "completed") and isinstance(baseline[k], (int, float))]
    absolute = {k: optimized[k] - baseline[k] for k in sorted(keys)}
    matched.append(dict(config=baseline["config"], point=baseline["point"],
                        baseline_completed=baseline["completed"], optimized_completed=optimized["completed"],
                        absolute=absolute,
                        percent={k: 100*delta/baseline[k] if baseline[k] else None for k, delta in absolute.items()}))

cross = []
for smaller in medians:
    if smaller["version"] != "optimized" or smaller["completed"] != 3:
        continue
    for larger in medians:
        if (larger["version"] != "baseline" or larger["completed"] != 3 or larger["point"] != smaller["point"]
                or rank[larger["config"]] <= rank[smaller["config"]]):
            continue
        if smaller["point"] == "join":
            metrics = {"join_totalMs_p95": "lower", "reconnect_totalMs_p95": "lower"}
        else:
            metrics = {"goodputPerSecond": "higher", "delivery_p95_ms": "lower", "delivery_p99_ms": "lower"}
        absolute = {k:smaller[k]-larger[k] for k in metrics}
        percentage = {k:100*absolute[k]/larger[k] if larger[k] else None for k in metrics}
        cross.append(dict(point=smaller["point"], optimized=smaller["config"], baseline=larger["config"],
                          all_strictly_better=all(absolute[k] > 0 if v == "higher" else absolute[k] < 0 for k, v in metrics.items()),
                          absolute=absolute, percent=percentage))

for name, rows in (("individual-runs", runs), ("run-medians", medians)):
    with (root/f"{name}.csv").open("w", newline="") as stream:
        writer = csv.DictWriter(stream, list(dict.fromkeys(k for r in rows for k in r)))
        writer.writeheader()
        writer.writerows(rows)

(root/"RESULTS.json").write_text(json.dumps({"runs": runs, "medians": medians, "matched_deltas": matched, "cross_config": cross}, indent=2)+"\n")
