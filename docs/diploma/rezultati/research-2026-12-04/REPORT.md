# Consolidated thesis performance findings

**The full optimization series let a smaller backend outperform the larger original backend for visitor joins and reconnects. For high-rate message sends, software improvements raised throughput within each resource tier, while the larger original tier retained an advantage over the smaller optimized tier at the higher tested rates.**

## Individual experiments

Percentages are relative differences in the recorded measurements, rounded. Rows select specific documented scenarios.

| Experiment | Scenario and measured effect | Trade-off or limit |
|:---|:---|:---|
| Original vertical scaling | At 10,000 offered messages/s, XS, S and M achieved 2,046, 3,233 and 4,926 delivered/s. Drain took 15.55, 8.37 and 4.12 seconds respectively. | A single run per point. L exceeded available Docker VM memory. |
| 1. Send authorization | At S/5,000 offered/s, SQL calls per accepted send fell 25.2% (2.672 → 2.000), goodput rose 29.1% (3,074 → 3,968/s), and delivery p95 fell 59.4% (2,516 → 1,021 ms). | The baseline query batching and CPU pressure vary by rate. |
| 2. Incremental joins | With 10,000 conversations and two operators, join SQL calls fell 50% (400 → 200), serialized payload fell 99.988% (892.66 MB → 105.2 kB), and join ACK p95 fell 99.1% (6,761 → 64 ms). | The 10,000-conversation point required an explicit event-drain barrier. Initial attempts are retained. The smallest two-operator join p95 rose slightly. |
| 3. Read receipts | With 100 messages, two tabs and 150 ms ACK delay, receipt requests fell 92.0% (200 → 16), SQL calls fell 78.9% (1,400 → 296) and payload fell 59.0% (127,100 → 52,138 bytes). | Last send to final read observed rose from 14.54 to 141.53 ms. Delivery latency did not improve uniformly. The 1,000- and 5,000-message matrices were not run. |
| 4. Frontend history processing | At 10,000 loaded messages, append store p95 fell about 60% (0.50 → 0.20 ms), while dispatch-to-DOM p95 fell 1.5% (197.3 → 194.4 ms). | Large mounted histories still dominated rendering. A run that overlapped regression testing was retained and replaced by an isolated run. |
| 5. Handshake expiry | At 10,000 buckets, inspected buckets fell 99.6% (2,571,179 → 10,321), cleanup p95 fell 99.5% (395.875 → 1.875 µs), and handshake p95 fell 13.1% (45.64 → 39.68 ms). | Deterministic rate-limit decisions matched. Expiring all entries at once still incurs heap removal costs. |
| 6. Message virtualization | At 10,000 loaded messages, operator dispatch-to-DOM p95 fell 97.7% (203.3 → 4.6 ms) and visitor p95 fell 97.4% (184.1 → 4.7 ms). Mounted messages went from 10,000 to 15 and 17 respectively. | Whole-fixture script CPU rose at 50 messages. Screen-reader announcements, audible playback and physical touch scrolling were not measured in that experiment. |

## Full revision comparison

- **Visitor joins and reconnects.** Optimized XS took 275 ms and 63 ms at p95 versus 6,968 ms and 6,894 ms on baseline M, reductions of 96.0% and 99.1%. Baseline XS did not meet the event-drain criterion in any of its three attempts.
- **Sends at 2,500 offered/s.** Optimized S and baseline M each delivered about 2,499/s. Delivery p95 was 1.97 ms on optimized S and 2.26 ms on baseline M.
- **Sends at 10,000 offered/s on M.** Both revisions emitted nearly 10,000/s. Goodput rose 13.8% (4,906 → 5,580/s), delivery p95 fell 24.4% (4.064 → 3.071 s), and drain fell 23.7% (4.153 → 3.167 s). The backlog at the four-second mark was 25,110 → 20,721. SQL calls per accepted send fell from 2.45 to 2.00.
- **Correctness.** 138 of 144 comparison attempts passed. Successful sends acknowledged, persisted and delivered all 1,805,200 timed messages with no ordering or identity errors. The six failures were three socket-setup failures and three baseline XS join drain failures. Final validation passed 38 Jest and seven Playwright tests, typecheck and production builds. Lint recorded one pre-existing warning.

[Full comparison and limitations](experiments/final-vertical-comparison/REPORT.md) · [Measured tables](experiments/final-vertical-comparison/TABLES.md)

## Interpretation

Offered load is the scheduled send rate. Achieved emit rate is what the driver sent. Goodput counts deliveries over the send and drain interval. The local four-second workload and shared host establish comparative burst behavior. Sustainable capacity under prolonged load remains unmeasured.

Browser dispatch-to-DOM latency starts at a local fixture dispatch. Socket delivery latency starts at the sender's emit and ends at operator delivery. The browser experiments isolate client processing and rendering. The final backend experiment excludes browser work, including virtualization and client receipt scheduling. Whole-revision results cannot attribute each effect to a single optimization. Native and Docker resource measurements answer different questions, and Docker quotas cannot be treated as managed-provider vCPUs.
