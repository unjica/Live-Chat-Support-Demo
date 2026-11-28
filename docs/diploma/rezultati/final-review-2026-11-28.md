# PR #18 targeted review, 28 November 2026

The edge cases were reproduced on `47c3894`. The application fixes were tested at `bf0ddb074ada9e93006b5be57e154691b3f45122`.

| Check | Before the fix | Verified behavior |
| --- | --- | --- |
| Operator receipt bound | The database had an undelivered row at sequence 1139. Opening history had delivered through 1137, yet `mark_read` persisted 1139. | `mark_read({ conversationId, sequence })` uses the browser's merged sequence, bounded by what the server offered to that socket. Positive sequences must belong to the conversation. Stale acknowledgments cannot decrease the shared read marker. The handler performs an indexed lookup and no history retrieval. |
| Send during reconnect recovery | Playwright held a recovery page ACK and sent a new message while recovering 106 missed messages. Sending completed and both threads converged in sequence order without duplicates. | The regression still passes. The acknowledged send and its broadcast merge by message ID. The reconnect checkpoint stays fixed until the missing range has been merged. The send path needed no application change. |
| Gap larger than one rate-limit window | A 6,001-message gap exhausted 120 events and stopped at the generic manual retry button. | The server replies with `RATE_LIMITED` and `retryAfterMs`. Recovery pauses and resumes from the rejected page on the same connection. The browser test waits for the real rate-limit window and verifies all 6,002 messages in the thread, including the starting message. The limit remains 120 events per minute. |

The read acknowledgment confirms browser receipt for the merged thread, using the server's per-socket offered sequence as an upper bound. A further disconnect during a pause restarts catch-up from the last completed in-memory checkpoint.

Local lint, typecheck, and build passed. Jest passed 32/32 and Playwright passed 5/5 against the dedicated local database.

[Jest output](jest-2026-11-28-final-review.txt) · [Playwright output](playwright-2026-11-28-final-review.txt) · [Pre-fix observations](reproduction-2026-11-28-final-review.txt) · [GitHub Actions job results](https://github.com/unjica/Live-Chat-Support-Demo/actions/runs/46090844055)

The earlier local performance measurements are preserved at their tested revision. [Benchmark evidence](history-pagination-2026-11-28.md)
