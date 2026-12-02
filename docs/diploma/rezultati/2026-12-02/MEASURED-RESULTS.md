# Measured results

Latency values are milliseconds. Each primary p95 is the median of six run-level nearest-rank p95 values.

## Open workflow p95

| Seed messages | A | B | C | A→B delta | B→C delta | A→C delta |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 5 | 2.08 | 2.32 | 2.29 | +0.25 (+11.9%) | -0.04 (-1.5%) | +0.21 (+10.2%) |
| 50 | 2.13 | 2.58 | 2.46 | +0.45 (+21.1%) | -0.12 (-4.7%) | +0.33 (+15.4%) |
| 500 | 5.00 | 4.98 | 2.58 | -0.02 (-0.5%) | -2.40 (-48.2%) | -2.43 (-48.5%) |
| 5,000 | 22.15 | 21.38 | 2.93 | -0.77 (-3.5%) | -18.45 (-86.3%) | -19.22 (-86.8%) |
| 10,000 | 40.55 | 40.04 | 3.45 | -0.51 (-1.3%) | -36.58 (-91.4%) | -37.09 (-91.5%) |

## Live workflow p95

| Seed messages | A | B | C | A→B delta | B→C delta | A→C delta |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 5 | 2.42 | 1.94 | 2.03 | -0.49 (-20.1%) | +0.09 (+4.8%) | -0.39 (-16.2%) |
| 50 | 2.59 | 1.91 | 1.97 | -0.67 (-26.1%) | +0.06 (+3.2%) | -0.61 (-23.7%) |
| 500 | 5.44 | 1.95 | 1.85 | -3.48 (-64.1%) | -0.11 (-5.5%) | -3.59 (-66.0%) |
| 5,000 | 21.91 | 2.01 | 1.97 | -19.90 (-90.8%) | -0.03 (-1.7%) | -19.94 (-91.0%) |
| 10,000 | 40.53 | 1.96 | 1.90 | -38.56 (-95.2%) | -0.06 (-3.2%) | -38.63 (-95.3%) |

## Individual operation p95

A embeds the read operation in a combined ACK. B and C measure it separately. The A embedded read duration is available in raw data and CSV with a server-side boundary.

| Seed messages | A live combined ACK | B live read ACK | C live read ACK | A / B / C delivery | B / C opening history ACK |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 5 | 1.45 | 1.05 | 1.06 | 0.90 / 0.86 / 0.84 | 1.03 / 0.98 |
| 50 | 1.60 | 1.06 | 1.06 | 0.85 / 0.85 / 0.86 | 1.22 / 1.17 |
| 500 | 4.20 | 1.03 | 1.01 | 1.04 / 0.88 / 0.81 | 3.04 / 1.18 |
| 5,000 | 18.62 | 1.06 | 1.06 | 1.20 / 0.86 / 0.83 | 17.08 / 1.59 |
| 10,000 | 34.90 | 1.03 | 1.05 | 1.32 / 0.92 / 0.85 | 33.56 / 1.99 |

## SQL and payload profile

Queries observed in the separate Prisma log profile. A full history selection with a read uses six data statements and two transaction statements. A separate history selection uses two data statements. A separate read uses four data statements plus BEGIN/COMMIT. A visitor send adds two data statements. The non-history return rows in the normal case are one per history authorization, three per read, and two per send. The UPDATE writes one row and returns a count. These totals exclude connection setup, health, profiling-only queries, and unrelated application notifications.

| Workflow | A SQL incl. BEGIN/COMMIT | B SQL incl. BEGIN/COMMIT | C SQL incl. BEGIN/COMMIT |
| --- | ---: | ---: | ---: |
| Initial history and read | 8 | 8 | 8 |
| Live send and new read | 10 | 8 | 8 |

| Seed messages | A / B / C initial history rows | A / B / C opening ACK bytes | A / B / C live ACK bytes (median run p50) |
| ---: | ---: | ---: | ---: |
| 5 | 5 / 5 / 5 | 1,411 / 1,478 / 1,478 | 5,371 / 337 / 337 |
| 50 | 50 / 50 / 50 | 13,418 / 13,485 / 13,485 | 17,381 / 337 / 337 |
| 500 | 500 / 500 / 51 | 134,370 / 134,437 / 13,603 | 138,351 / 339 / 339 |
| 5,000 | 5,000 / 5,000 / 51 | 1,352,872 / 1,352,939 / 13,705 | 1,356,871 / 341 / 341 |
| 10,000 | 10,000 / 10,000 / 51 | 2,707,874 / 2,707,941 / 13,707 | 2,711,891 / 343 / 343 |

## Exhaustive history traversal profile

Single instrumented traversal per size and variant after 32 live messages. Elapsed time includes real waits and local merging. Active ACK time sums successful request latencies only.

| Seed messages | Variant | Pages | Rows returned incl. lookahead | ACK bytes | Active ACK ms | Rate-limit wait ms | Elapsed ms |
| ---: | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 5 | A | 1 | 37 | 8,416 | 1.40 | 0.00 | 1.42 |
| 5 | B | 1 | 37 | 8,386 | 1.10 | 0.00 | 1.13 |
| 5 | C | 1 | 37 | 8,386 | 0.71 | 0.00 | 0.74 |
| 50 | A | 1 | 82 | 20,426 | 1.60 | 0.00 | 1.64 |
| 50 | B | 1 | 82 | 20,396 | 0.88 | 0.00 | 0.93 |
| 50 | C | 2 | 83 | 20,450 | 1.36 | 0.00 | 1.42 |
| 500 | A | 1 | 532 | 141,410 | 3.35 | 0.00 | 3.60 |
| 500 | B | 1 | 532 | 141,379 | 2.60 | 0.00 | 2.85 |
| 500 | C | 11 | 542 | 141,927 | 7.48 | 0.00 | 8.01 |
| 5,000 | A | 1 | 5,032 | 1,359,944 | 16.54 | 0.00 | 18.72 |
| 5,000 | B | 1 | 5,032 | 1,359,912 | 18.95 | 0.00 | 21.15 |
| 5,000 | C | 101 | 5,132 | 1,365,490 | 65.09 | 0.00 | 70.86 |
| 10,000 | A | 1 | 10,032 | 2,714,978 | 33.20 | 0.00 | 37.50 |
| 10,000 | B | 1 | 10,032 | 2,714,945 | 30.21 | 0.00 | 34.46 |
| 10,000 | C | 201 | 10,232 | 2,726,123 | 192.90 | 59950.95 | 60160.10 |

## Historical replay and final original workload

| Series | Revision | Runs | Visitor to operator p95, median [min, max] | Operator to visitor p95, median [min, max] |
| --- | --- | ---: | --- | --- |
| historical | 1114039 | 6 | 0.95 [0.83, 1.17] | 0.91 [0.78, 1.00] |
| historical | f7e5c08 | 6 | 0.99 [0.87, 1.13] | 0.92 [0.79, 1.00] |
| original | final | 6 | 1.05 [0.81, 1.37] | 0.93 [0.88, 1.22] |

All variants, sizes and primary operation samples, including warm-ups and outliers, are in [controlled-samples.csv](controlled-samples.csv). See [controlled-run-summary.csv](controlled-run-summary.csv) for run-level p50/p95/p99/mean/max and [controlled-comparisons.csv](controlled-comparisons.csv) for all absolute and percentage pairwise deltas. Profiles and rate-limit waits are retained separately.

## Repeated exhaustive workflow

Cold read watermark after a history warm-up. Elapsed includes required throttling and page merging, and active ACK sums successful calls only.

| Seed messages | Variant | Runs | History pages | Median active ACK ms | Median wait ms | Median elapsed ms [min, max] |
| ---: | --- | ---: | ---: | ---: | ---: | --- |
| 5 | A | 6 | 1 | 2.26 | 0.00 | 2.30 [1.97, 2.61] |
| 5 | B | 6 | 1 | 3.12 | 0.00 | 3.15 [3.00, 3.61] |
| 5 | C | 6 | 1 | 3.28 | 0.00 | 3.32 [3.07, 3.59] |
| 50 | A | 6 | 1 | 2.24 | 0.00 | 2.31 [2.23, 2.35] |
| 50 | B | 6 | 1 | 3.28 | 0.00 | 3.34 [3.16, 3.42] |
| 50 | C | 6 | 1 | 3.36 | 0.00 | 3.43 [3.22, 4.08] |
| 500 | A | 6 | 1 | 4.19 | 0.00 | 4.50 [4.36, 4.70] |
| 500 | B | 6 | 1 | 5.43 | 0.00 | 5.72 [5.61, 6.38] |
| 500 | C | 6 | 10 | 11.55 | 0.00 | 12.03 [11.74, 12.49] |
| 5,000 | A | 6 | 1 | 18.50 | 0.00 | 20.63 [19.83, 21.03] |
| 5,000 | B | 6 | 1 | 20.45 | 0.00 | 22.70 [21.56, 25.90] |
| 5,000 | C | 6 | 100 | 77.48 | 0.00 | 82.84 [79.40, 85.60] |
| 10,000 | A | 6 | 1 | 34.65 | 0.00 | 38.96 [38.44, 43.05] |
| 10,000 | B | 6 | 1 | 36.33 | 0.00 | 40.88 [39.93, 45.19] |
| 10,000 | C | 6 | 200 | 172.80 | 59950.66 | 60135.93 [60128.00, 60141.88] |

## Process resource measurements

Values below are medians for the 10,000-message primary runs. CPU time is cumulative per backend process. RSS is a post-run backend snapshot, not a peak. Driver peak includes seeding, serialization and observation.

| Variant | Backend CPU seconds | Backend snapshot RSS MiB | Driver peak RSS MiB |
| --- | ---: | ---: | ---: |
| A | 1.64 | 272.1 | 276.6 |
| B | 0.57 | 191.6 | 275.8 |
| C | 0.28 | 105.7 | 234.2 |
