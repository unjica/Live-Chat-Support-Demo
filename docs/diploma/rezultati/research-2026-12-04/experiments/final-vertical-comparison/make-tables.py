import json
from pathlib import Path

root = Path(__file__).resolve().parent
result = json.loads((root / "RESULTS.json").read_text())


def f(r, key, precision=1):
    value = r.get(key)
    return "—" if value is None else f"{value:,.{precision}f}"


def section(title, headers, rows):
    return [f"## {title}", "", "| " + " | ".join(headers) + " |", "| " + " | ".join("---" for _ in headers)
            + " |", *("| " + " | ".join(map(str, row)) + " |" for row in rows), ""]


send, join = [], []
for r in result["medians"]:
    config, point, version = [r[k] for k in ("config", "point", "version")]
    completed = f"{r['completed']}/{r['attempted']}"
    if point == "join":
        for phase in ("join", "reconnect"):
            join.append([config, version, phase, completed, "/".join(f(r, f"{phase}_totalMs_p{q}") for q in (50, 95, 99)),
                         *[f(r, phase + "_" + k, p) for k, p in (("sql_calls", 0), ("bytes", 0), ("cpu_ms", 0),
                             ("rss_mib", 1), ("throttle_periods", 0), ("loop_max_ms", 1))]])
        continue
    send.append([config, point, version, completed, *[f(r, k, 0) for k in ("achievedSendRate", "goodputPerSecond")],
                 "/".join(f(r, f"delivery_p{q}_ms") for q in (50, 95, 99)),
                 *[f(r, k, p) for k, p in (("backlog_at_four_seconds", 0), ("drainMs", 1), ("cpu_pct_one_core", 1),
                    ("rss_mib", 1), ("throttle_periods", 0), ("loop_max_ms", 1), ("sql_calls", 0), ("delivered", 0))]])

report = ["# Run-level medians", "",
          "Medians summarize successful runs. The completed fraction shows the number of successes over attempts. Raw runs and snapshot logs include failures. Join latency is connection start to join ACK. CPU percentages are expressed in units of one core.", "",
          *section("Four-second sends", ("Config", "Offered /s", "Version", "Completed", "Emit /s", "Goodput /s",
              "Delivery p50/p95/p99 ms", "Backlog", "Drain ms", "CPU %", "RSS MiB", "Throttle periods", "Max loop ms",
              "SQL calls", "Delivered"), send),
          *section("10,000 seeded conversations, two operators", ("Config", "Version", "Phase", "Completed", "p50/p95/p99 ms",
              "SQL calls", "Payload bytes", "CPU ms", "RSS MiB", "Throttle periods", "Max loop ms"), join),
          "[Individual runs](individual-runs.csv) · [Medians CSV](run-medians.csv) · [Full aggregates and cross-configuration deltas](RESULTS.json)", ""]
(root / "TABLES.md").write_text("\n".join(report))
