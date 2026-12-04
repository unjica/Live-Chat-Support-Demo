# Thesis performance evidence

The archive covers the local scalability work from the original application revision `f953eb334493c1f70465966ec5c0e9e250b7f227` to the final optimized revision `8de09779d473070f472a6b5a5daed43588f51aef`. The December 2 testing and reproducibility audit is preserved separately in the open PR #19. [December 2 evidence at its recorded commit](https://github.com/unjica/Live-Chat-Support-Demo/tree/c42eb27d0b2a7adb1e17eff54f976bd10a80374a/docs/diploma/rezultati/2026-12-02)

- [Consolidated report](REPORT.md)
- [File inventory with source and publication digests](FILE-INVENTORY.tsv)
- [Publication checksums](SHA256SUMS)
- [Verification and known gaps](VERIFICATION.txt)
- [Reproduction and source provenance](REPRODUCE.md)

| Experiment | Tested revisions, baseline → optimized | Evidence |
|:---|:---|:---|
| Original Docker vertical scaling | `f953eb334493` | [Directory](experiments/vertical-docker), [results](experiments/vertical-docker/RESULTS.json), [environment](experiments/vertical-docker/environment.txt) |
| 1. Send authorization | `f953eb334493` → `8ea091da3c5e` | [Directory](experiments/send-authorization), [tables](experiments/send-authorization/TABLES.md), [individual runs](experiments/send-authorization/individual-runs.csv) |
| 2. Incremental joins | `8ea091da3c5e` → `c133d4192f21` | [Directory](experiments/incremental-joins), [individual runs](experiments/incremental-joins/individual-runs.csv), [medians](experiments/incremental-joins/run-medians.csv) |
| 3. Read receipts | `c133d4192f21` → `27bd72645c8d` | [Directory](experiments/read-receipts), [method](experiments/read-receipts/METHOD.md), [medians](experiments/read-receipts/run-medians.csv) |
| 4. Frontend history | `27bd72645c8d` → `e960d2181481` | [Directory](experiments/frontend-history), [method](experiments/frontend-history/METHOD.md), [medians](experiments/frontend-history/run-medians.csv) |
| 5. Handshake expiration | `e8a5d98eb67e` → `6e2dbd423e04` | [Directory](experiments/handshake-buckets), [method](experiments/handshake-buckets/METHOD.md), [medians](experiments/handshake-buckets/run-medians.csv) |
| 6. Message virtualization | `6e2dbd423e04` → `8de09779d473` | [Directory](experiments/virtualized-threads), [report](experiments/virtualized-threads/REPORT.md), [medians](experiments/virtualized-threads/run-medians.csv) |
| Final comparative Docker scaling | `f953eb334493` → `8de09779d473` | [Directory](experiments/final-vertical-comparison), [report](experiments/final-vertical-comparison/REPORT.md), [tables](experiments/final-vertical-comparison/TABLES.md), [individual runs](experiments/final-vertical-comparison/individual-runs.csv) |

The frontend-history follow-up `e8a5d98eb67e` restored reconnect notifications and was regression-tested. It was outside the fixture workload for optimization 4. [Full source commit and tree IDs](source/ancestry.tsv)

Additional exploratory work includes [native scalability](experiments/local-scalability/REPORT.md), [resource-instrumented samples](experiments/resources-followup), and the [throughput threshold follow-up](experiments/throughput-threshold-2026-12-03). Existing exploratory charts remain in the local archive. No charts were created for this publication.
