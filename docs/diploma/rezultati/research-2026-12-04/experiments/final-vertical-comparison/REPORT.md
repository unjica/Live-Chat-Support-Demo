# Final comparative vertical scaling

**The optimized backend on XS beat the baseline on both S and M for visitor join and reconnect bursts. For message sends, optimized S matched baseline M goodput at 2,500 offered messages/s with lower tail latency. At 5,000 offered messages/s and above, the larger baseline still delivered more than the smaller optimized backend in comparisons with three successful runs per version.**

Original `f953eb334493c1f70465966ec5c0e9e250b7f227` is an ancestor of optimized `8de09779d473070f472a6b5a5daed43588f51aef`. The path contains all six optimizations across eight commits. The same ARM64 Docker VM supplied 15 CPUs and 7.75 GiB RAM. XS, S and M ran with 1/2/4 CPUs and 1/2/4 GiB respectively. L (8 CPUs, 8 GiB) remained unsupported because its memory limit exceeded total VM RAM. PostgreSQL 18.6, its 2 CPU / 2 GiB allocation, and Prisma pool size 31 were held fixed. [Ancestry](ancestry.txt) · [Environment](environment.txt)

## Sends

Each rate was offered for four seconds. Values are successful-run medians. At 10,000/s, M emitted almost 10,000/s on both revisions.

| Offered /s | Config | Goodput /s, baseline → optimized | Delivery p95, baseline → optimized | Drain, baseline → optimized |
|---:|:---|---:|---:|---:|
| 2,500 | XS | 1,799 → 2,294 | 1,935 → 522 ms | 1,560 → 359 ms |
| 5,000 | S | 3,163 → 4,265 | 2,373 → 706 ms | 2,322 → 688 ms |
| 5,000 | M | 4,997 → 4,996 | 64.4 → 27.7 ms | 2.6 → 2.4 ms |
| 10,000 | M | 4,906 → 5,580 | 4,064 → 3,071 ms | 4,153 → 3,167 ms |

At 2,500/s, optimized S and baseline M each delivered about 2,499/s. Optimized S p95/p99 were 1.97/3.05 ms against baseline M's 2.26/3.83 ms. The goodput difference was 0.11/s. At 5,000/s, optimized S still reached its 2-CPU quota. On M at 10,000/s, the backlog at four seconds fell from 25,110 to 20,721. Average sampled CPU fell from 353% to 312% of one core, sampled RSS from 703 to 529 MiB, throttled periods from 7 to 1, and maximum observed event-loop delay from 87 to 63 ms. SQL calls per accepted send fell from 2.45 to 2.00. At 100/s they fell from 3.00 to 2.00. At higher rates the baseline grouped some authorization reads, so measured SQL calls per message varied with load.

XS and S ran close to their respective CPU quotas under high send load. Backlog still grew on M even with lower throttling. This experiment did not isolate the remaining bottleneck between database work, the application and the shared load generator. At 100/s, delivery p50 increased by 0.06–0.54 ms across configurations. Delivery p99 also rose by about 0.16 ms at S/500 and 0.17 ms at M/1,000.

## Visitor joins and reconnects

The workload was two operators, 10,000 seeded conversations, and 100 visitor joins and reconnects. Latency is connection start to join ACK.

| Config | Baseline join / reconnect p95 | Optimized join / reconnect p95 |
|:---|---:|---:|
| XS | No completed run | 275 / 63 ms |
| S | 13,240 / 12,583 ms | 126 / 64 ms |
| M | 6,968 / 6,894 ms | 122 / 66 ms |

Optimized XS reduced join and reconnect p95 by 96.0% and 99.1% versus baseline M. Optimized S also beat baseline M. On M, the join phase went from 400 to 200 SQL calls, 892.4 MB to 105.2 kB of serialized application payload, 26.82 s to 0.34 s of sampled CPU time, and 2,161 to 267 MiB of sampled peak RSS. The same phase measured maximum event-loop delay of 574 → 23 ms.

## Correctness and limitations

Of 144 scheduled runs, 138 passed. Successful sends acknowledged, persisted and delivered all 1,805,200 timed messages with no duplicates, missing messages, ordering errors, or cross-conversation deliveries. All 15 completed join runs passed list, presence and multiple-tab checks. Three baseline XS join runs timed out at the event-drain barrier (476–480 of 600 expected events). Two optimized XS/10,000 and one baseline S/7,500 send runs failed socket setup before the burst. No container OOM kill was recorded. Failed attempts are included in the raw evidence and excluded from successful-run medians. The interrupted run and its resume are documented separately.

These are local four-second bursts on one Docker VM, with PostgreSQL and the load generator sharing the same host. Throughput ceiling and tail latency do not establish sustainable capacity. SQL and event-loop instrumentation were applied equally to both versions. The whole-revision comparison cannot attribute every effect to an individual optimization. Browser rendering and client read-receipt scheduling are outside the socket workload. [Separate browser evidence](../virtualized-threads/REPORT.md)

Final validation passed 38 Jest tests, seven Playwright tests, typecheck and production builds. Lint reported one pre-existing unused-variable warning. Prior evidence checksums verified and no source, deployment or production systems were modified.

[Full tables](TABLES.md) · [Individual runs](individual-runs.csv) · [Aggregates and cross-configuration deltas](RESULTS.json) · [Reproduction](REPRODUCE.md)
