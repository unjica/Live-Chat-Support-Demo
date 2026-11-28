# History pagination verification, 28 November 2026

Application revision `3ab1a7b`. The local evidence and the first GitHub Actions PR run used `f7e5c08f53b9f318c717c2e1dad12256f7e645cf`, which adds the branch's Vercel deployment guard.

## Functional evidence

- Jest passed 32/32 against a dedicated local PostgreSQL 14.17 database. The mark-read test checks the ACK and the second operator's broadcast, verifies the stored sequence, and asserts that `ChatService.history()` was never called. The paging tests exercise invalid cursors, cross-conversation access, and recovery across three pages with a gap in the global sequence. [Jest output](jest-2026-11-28-history-pagination.txt)
- Playwright passed 4/4 in Chromium against the local production builds. Both browsers recovered 106 missed messages in order after a transport interruption, without reloading. In the pagination test, a live message came through while an older-page ACK was held. The operator emitted `mark_read` without an additional `select_conversation`. [Playwright output](playwright-2026-11-28-history-pagination.txt)
- GitHub Actions passed validation and Docker Compose smoke, including lint, typecheck, build, the frontend bundle secret scan, Jest (32/32), and Playwright (4/4). The evidence records the application commit tested before the evidence files were added. [PR workflow](https://github.com/unjica/Live-Chat-Support-Demo/actions/runs/46089589635) · [Job results](ci-2026-11-28-history-pagination.json) · [Log excerpt](ci-2026-11-28-history-pagination.txt)

## Existing benchmark repeated three times

The unchanged `scripts/bench/latency-and-concurrency.cjs` drove 100 sequential round trips and a burst of 100 concurrent visitors sending five messages each, followed by 100 operator replies. Each replicate used a fresh Nest process with the production build and a fresh migrated PostgreSQL 18.6 database. Both driver and server used Node 22.21.1 on an Apple M5 Pro with 15 logical CPUs. The benchmark used a local API at `127.0.0.1:43201` and assigned one synthetic source IP per socket through the configured `x-real-ip` header.

Median of the three run-level values, in milliseconds.

| Metric | 26 Oct baseline | 28 Nov feature branch |
| --- | ---: | ---: |
| Visitor send ACK p95 | 2.92 | 1.10 |
| Visitor → operator p95 | 2.95 | 1.08 |
| Operator → visitor p95 | 2.96 | 0.94 |
| Connect and join 100 visitors | 192.9 | 73.6 |
| Total burst including the scripted 1.5-second wait | 1683.8 | 1591.4 |

All three current runs recorded 500/500 successful visitor sends, 100/100 successful operator replies, 600/600 deliveries to the operator, and complete in-thread delivery to 100/100 visitors. No visitor saw a foreign message. The sampled history was strictly increasing by sequence in every run. [Run 1](bench-2026-11-28-history-pagination-run1.json) · [Run 2](bench-2026-11-28-history-pagination-run2.json) · [Run 3](bench-2026-11-28-history-pagination-run3.json)

The October archive records Node 22.23.4 and an eight-core host, so the timing differences do not isolate the feature's effect. The benchmark measures loopback message exchange and a short history lookup. Functional tests cover pagination, mark-read, and reconnect behavior. [Historical methodology and results](../06-dokazi-hipotez.md)
