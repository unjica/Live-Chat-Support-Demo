# Final comparative vertical scaling

Use a fresh output directory with copies of the runners and no `status.tsv`. Place the baseline and optimized source revisions in separate worktrees. Install their locked dependency trees if they are unavailable. Use host Node 22.21.1 and set `worktree.txt` to the clean optimized checkout's path. Run the following from the output directory, using the baseline checkout as `AUDIT_SOURCE`.

```bash
mkdir -p builds/optimized
(cd "$(cat worktree.txt)" && npm run build -w backend)
cp -R "$(cat worktree.txt)/backend/dist/." builds/optimized/
AUDIT_SOURCE=/absolute/path/to/baseline bash run.sh > benchmark.log 2>&1
bash regression.sh > regression.log 2>&1
python3 summarize.py
```

The runner uses the original local ARM64 backend and PostgreSQL image IDs and never pulls images. The baseline uses the backend built into the original image, and the optimized revision uses its compiled backend mounted read-only into the same image. All driver connections are loopback and PostgreSQL is fresh for each run. Backend-to-database traffic stays on a dedicated local bridge with masquerading disabled. PostgreSQL uses 2 CPU quotas, 2 GiB RAM, no additional swap allowance, 128 MB shared buffers, 100 max connections, and the same Prisma connection limit of 31. See `environment.txt`, individual limits files, and `ancestry.txt`.

The send workload uses the original 4-second paced offer, same conversation distribution, one connected operator, and one warm-up send. The join scenario reuses the 10,000 seeded conversations, two operators, and 100 visitor joins and token-based reconnects. It uses the previously established operator-event drain barrier. Each pair alternates version order by repetition. The original L configuration is omitted when its 8 GiB limit exceeds total VM RAM.

Goodput divides delivered messages by elapsed time from the first scheduled emit through the later of last delivery or the end of emission. Backlog is messages emitted but still undelivered at the nominal 4-second boundary. Drain begins at the actual end of emission. Delivery latency starts at actual emission, so generator scheduling lag is recorded separately. Correctness compares exact persisted and received IDs, content, sequence, and conversation. Join correctness compares both operators' lists and presence against database metadata and expected connections, including multiple tabs.

SQL counts use per-database `pg_stat_statements` deltas, with snapshots bracketing the measured workload. Cgroup CPU and throttling deltas and PID 1 RSS use the original approximately 200 ms sampler. For throughput the sampler uses the first and last samples within the bracket. For joins it uses the nearest samples surrounding each phase. Reported RSS is sampled peak, and CPU percentages are in units of one core. Event-loop delay uses the join benchmark's 10 ms-resolution, 250 ms-window monitor on both revisions. The throughput monitor omits per-event logging to preserve the original send workload's instrumentation as closely as possible. Its summaries are the maximum observed delay and the maximum of window p95 values, not pooled p95. These SQL and event-loop probes are additions to the original vertical-scaling experiment. The comparison uses matched instrumented runs.

Compare run-level medians. Failed rows remain in the archive and are excluded from successful-run medians with their counts disclosed. The cross-configuration output tests strict comparisons at the same offered rate and requires all three successful runs per version. Small differences near the offered ceiling should be interpreted with the run-to-run spread. Socket benchmarks do not exercise frontend virtualization, browser rendering, or frontend receipt scheduling. See the separate `../virtualized-threads/` evidence.

The first setup attempt is retained. The matrix was interrupted after 108 completed attempts during the next baseline run. The original process had exited while its two benchmark containers still held the ports. Those containers were matched to their recorded IDs, their logs preserved, and only those containers removed. The resumed matrix used the same Docker resources and settings and skipped every tuple already in `status.tsv`. Outputs from the interrupted run and the first resume attempt are retained under `interrupted-matrix/` and `resume-port-conflict/`. To resume a similarly interrupted matrix after clearing its own stale containers, invoke `resume.sh` with the same `AUDIT_SOURCE`, then rerun the summaries. Preserve any incomplete stage files first.

```bash
python3 make-tables.py
```
