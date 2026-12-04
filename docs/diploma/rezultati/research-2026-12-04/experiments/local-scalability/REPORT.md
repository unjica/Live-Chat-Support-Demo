# Local scalability exploration — 2 December 2026

Application commit f953eb334493c1f70465966ec5c0e9e250b7f227. The existing compiled backend and locked dependencies ran on the Apple M5 Pro, 15 logical CPUs, 24 GiB RAM, macOS 27.2.1 (26B131), native arm64 Node.js 22.21.1 and PostgreSQL 18.6. HTTP and Socket.IO used 127.0.0.1:43519. The test origin was 127.0.0.1:43520. PostgreSQL listened on 127.0.0.1:55519. No frontend or remote service was started or accessed. Each stage used a fresh process and database. Runs were sequential and the isolated cluster was stopped afterward.

## Message throughput

| Target /s | Actual emit /s | Sent / accepted / ACKs / persisted / delivered | Delivered in 4 s | Goodput incl. drain /s | Drain ms | ACK p50 / p95 / p99 ms | Delivery p50 / p95 / p99 ms | Rejected / timeout / rate-limited |
| ---: | ---: | --- | ---: | ---: | ---: | --- | --- | --- |
| 100 | 100.21 | 400 / 400 / 400 / 400 / 400 | 400 | 100.11 | 3.79 | 2.72 / 3.69 / 4.12 | 2.73 / 3.73 / 4.16 | 0 / 0 / 0 |
| 500 | 500.10 | 2,000 / 2,000 / 2,000 / 2,000 / 2,000 | 1,999 | 499.95 | 1.18 | 1.03 / 1.39 / 2.27 | 1.00 / 1.36 / 2.25 | 0 / 0 / 0 |
| 1,000 | 1,000.11 | 4,000 / 4,000 / 4,000 / 4,000 / 4,000 | 3,998 | 999.86 | 1.00 | 0.83 / 1.09 / 1.64 | 0.82 / 1.06 / 1.62 | 0 / 0 / 0 |
| 2,500 | 2,499.81 | 10,000 / 10,000 / 10,000 / 10,000 / 10,000 | 9,997 | 2,499.15 | 1.06 | 0.85 / 1.33 / 1.85 | 0.84 / 1.29 / 1.83 | 0 / 0 / 0 |
| 5,000 | 4,999.72 | 20,000 / 20,000 / 20,000 / 20,000 / 20,000 | 19,991 | 4,997.79 | 1.55 | 1.02 / 1.64 / 2.43 | 1.00 / 1.62 / 2.39 | 0 / 0 / 0 |
| 10,000 | 9,999.58 | 40,000 / 40,000 / 40,000 / 40,000 / 40,000 | 39,652 | 9,949.97 | 19.94 | 116.63 / 169.71 / 178.56 | 116.60 / 169.69 / 178.55 | 0 / 0 / 0 |


The highest stage used 400 authenticated visitor sockets and one operator. One-second delivery counts were 8,929, 9,351, 10,649, 10,723. Goodput runs from the beginning of the offer to its end or the final delivery, whichever came later. Drain starts at the end of the actual emission window. Warm-up is excluded. This measures a four-second paced workload, including its backlog. It does not establish minute-scale sustained throughput.

## Concurrent visitors

| Visitors | Connected / joined | Socket / join failures | Handshake p50 / p95 / p99 ms | Delivery p50 / p95 / p99 ms | Reply to visitor p95 ms | Verified histories | Active work ms | Total ms |
| ---: | --- | --- | --- | --- | ---: | ---: | ---: | ---: |
| 100 | 100 / 100 | 0 / 0 | 22.85 / 23.54 / 23.69 | 14.09 / 14.96 / 15.49 | 9.22 | 100 | 336.00 | 444.60 |
| 250 | 250 / 250 | 0 / 0 | 41.16 / 44.82 / 45.06 | 33.23 / 53.97 / 54.37 | 19.15 | 250 | 477.58 | 729.86 |
| 500 | 500 / 500 | 0 / 0 | 73.61 / 76.18 / 76.21 | 56.99 / 72.65 / 74.23 | 41.70 | 500 | 673.73 | 1,317.00 |
| 750 | 750 / 750 | 0 / 0 | 105.56 / 108.83 / 126.48 | 76.64 / 99.90 / 107.55 | 63.16 | 750 | 904.89 | 2,090.99 |
| 1,000 | 1000 / 1000 | 0 / 0 | 129.67 / 165.95 / 166.13 | 98.38 / 117.01 / 120.53 | 89.01 | 1000 | 1,159.17 | 3,097.47 |


All visitor sockets connected concurrently and stayed open. Authentication was batched in groups of 25, with separate raw join times. All visitor flows then ran concurrently, with each visitor awaiting five sends in sequence. Authenticated operators handled at most 100 replies per socket to respect the existing event limit. The table's delivery percentile combines visitor and reply delivery to the observing operator. The reply-to-visitor column measures delivery at its destination. Identity and ascending persisted sequence were verified for every six-message conversation. Total time includes authentication, a brief observation interval, and persistence verification.

## Large conversation history

| Seed rows | Seed ms | Open/latest 50 median ms | Older 50 median ms | Midpoint median ms | Oldest 50 median ms | Send ACK ms | Send to operator ms | Mark read ms | Latest / mark read ACK bytes |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| 10,000 | 164.68 | 1.76 | 1.54 | 1.13 | 0.76 | 0.94 | 0.93 | 1.71 | 10,857 / 100 |
| 50,000 | 770.39 | 0.89 | 0.92 | 0.80 | 0.67 | 2.22 | 2.20 | 1.57 | 10,957 / 100 |
| 100,000 | 1,574.25 | 0.97 | 0.95 | 0.86 | 0.72 | 1.04 | 1.03 | 2.80 | 10,958 / 101 |


Opening and latest-page retrieval use the same event. Each depth has three observations within one run after a warm-up. Database seeding and anchor lookup are outside these times. Sampled pages matched their expected contents, ascending unique sequence, correct cursor, and conversation isolation. A subsequent message persisted, appeared in the latest page and advanced the read watermark. The benchmark sampled representative pages rather than traversing all stores. ACK bytes are serialized JSON without WebSocket framing. SQL statement counts were unavailable from the unchanged Prisma logging configuration.

## Resource observations

Primary resource sampling captured startup only because each load phase finished in under five seconds. The table uses separate, instrumented follow-up runs at the highest level of each workload. CPU and RSS are sampled process-level values. PostgreSQL counts exclude the observer connection. Pool queue depth and saturation remain unverified.

| Workload | Level | Backend CPU % / RSS MiB max observed | Driver CPU % / RSS MiB max observed | DB active / total sessions max observed | Min reported free memory |
| --- | ---: | --- | --- | --- | ---: |
| throughput | 10,000 | 483.50 / 505.75 | 48.40 / 387.02 | 1 / 31 | 44% |
| visitors | 1,000 | 485.10 / 502.30 | 44.30 / 235.64 | 0 / 31 | 44% |
| history | 100,000 | 49.40 / 104.67 | 57.70 / 148.11 | 1 / 3 | 44% |

The instrumented top-rate follow-up delivered 40,000 messages with a p95 of 690.41 ms and goodput of 8,949.43/s. The higher latency and lower goodput reinforce that the top offered rate is not a robust throughput rating. The effect of sampling overhead cannot be separated from run-to-run variation.


## Conclusions and next steps

The highest completed primary levels were the 10,000/s offer, 1,000 actively communicating visitors, and sampled pagination with 100,000 stored messages. No primary stage reported a crash, correctness failure, rate-limit response, or unexpected disconnect. The first large throughput degradation was delivery p95 at the 10,000/s stage, rising from about 1.62 ms at 5,000/s to 169.69 ms. The precise bottleneck cannot be isolated from one shared host and one primary run. Visitor delivery and completion times rose with load. Paging remained fast at the depths sampled.

The handshake limiter used the December audit's configured synthetic per-client IP buckets on loopback. Existing handshake and socket limits stayed enabled. The workload therefore does not estimate many visitors behind one IP or a single operator replying to all visitors. The load generator, database and backend competed for resources on one Mac. Existing swap allocation was already high. The guard tracked active swap-outs, free-memory percentage and per-process RSS. The first resource follow-up setup hit the Unix socket path limit before opening its database. Its logs are preserved under resources-setup-attempt.

Next steps would be multi-minute offers around the observed latency knee, repeated trials, a separate load generator, and measurement of database pool queues. Shared-IP and single-operator runs could independently quantify the existing rate-limit constraints.

## Evidence

See [REPRODUCE.md](REPRODUCE.md), [RESULTS.json](RESULTS.json), and [FILES.txt](FILES.txt). Status, per-message records, deliveries, logs and samples are grouped by workload and level. The historical audit, application source and diploma were left unchanged.

