# Message-list virtualization results

Baseline `6e2dbd423e044c22d98e00c3c8fc19d714ac0d47`. Optimized `8de09779d473070f472a6b5a5daed43588f51aef`. Apple M5 Pro, native ARM64 macOS 27.2.1, Node.js 22.21.1, headless Chromium 156.0.8078.4. The integration suite used isolated PostgreSQL 18.6.

Each cell is baseline → optimized, using the median of three run-level values. The operator ran at 1280×800 and the visitor at 390×844.

| Loaded messages | Operator nodes | Visitor nodes | Operator dispatch-to-DOM p95 (ms) | Visitor dispatch-to-DOM p95 (ms) |
|---:|---:|---:|---:|---:|
| 50 | 50 → 15 | 50 → 17 | 6.0 → 3.9 | 5.5 → 3.9 |
| 500 | 500 → 15 | 500 → 17 | 20.6 → 4.3 | 22.3 → 3.8 |
| 1,000 | 1,000 → 15 | 1,000 → 17 | 25.6 → 4.0 | 26.0 → 3.7 |
| 5,000 | 5,000 → 15 | 5,000 → 17 | 98.6 → 4.3 | 95.6 → 4.0 |
| 10,000 | 10,000 → 15 | 10,000 → 17 | 203.3 → 4.6 | 184.1 → 4.7 |

All 30 paired-matrix runs completed and both interfaces passed the fixture correctness assertions in each run. Across all optimized runs, the measured anchor shift after prepending was 0 px and offscreen appends produced 0 px scroll movement. The separate notification-source probe passed on both interfaces.

At 10,000 rows, initialization fell from 363.8 to 27.7 ms for the operator and from 403.7 to 31.0 ms for the visitor. Script CPU over the fixture fell from 1,952.3 to 116.2 ms and 1,979.6 to 122.5 ms respectively. Median long task counts fell from 11 to 0 for each. Operator prepend completion fell from 252.2 to 33.3 ms and visitor completion from 180.8 to 33.0 ms. Operator and visitor store p95 were about 0.2 → 0.3 ms.

At 50 rows, script CPU rose from 52.0 to 80.1 ms for the operator and from 50.7 to 75.4 ms for the visitor over the full fixture. Programmatic scroll-frame p95 was 16.8 → 18.2 ms for the operator and 16.7 → 18.0 ms for the visitor at 10,000 loaded rows. Scroll timings include the wait for animation frames and do not measure physical touchscreen scrolling. The results are local production-build fixture measurements and exclude transport and database latency.

38 Jest and seven Playwright tests passed. Lint completed with one pre-existing unused-variable warning. Typecheck and production builds passed. Earlier browser failures were retained. The stable-height older-history control fixed the 8 px shift observed during the first anchoring check.

[Run-level results](individual-runs.csv) · [Medians](run-medians.csv) · [JSON results](RESULTS.json) · [Method and reproduction](METHOD.md) · [Environment](environment.txt) · [Playwright log](playwright.log) · [Notification log](notification-check.log)
