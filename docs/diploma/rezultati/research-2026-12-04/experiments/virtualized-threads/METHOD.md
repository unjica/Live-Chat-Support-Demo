# Virtualized message threads

The shared list uses pinned TanStack React Virtual 3.14.9, with stable IDs, ResizeObserver row measurement, end anchoring, and conditional follow-on-append. The scroll region is keyboard-focusable and reports logical list positions to assistive technology. The pagination button remains available outside the recycled rows. Read receipts, notifications, message identity and socket synchronization continue to use the store and socket handlers.

For N loaded messages and V mounted rows including overscan, rendered message nodes change from O(N) to O(V). The logical store, virtualizer measurement metadata, and operator thread-item projection still retain O(N) space. The visitor still filters the loaded thread and the operator still merges presence notices into the display sequence, so those operations remain O(N). With cached measurements the virtualizer selects a range using a binary search plus O(V) range work. A size/keys change can require O(N) cache recomputation or anchor lookup. Row height estimates are corrected as rows mount. The store's immutable array copy remains O(N) for an append. This change does not add a backend dependency or change history requests.

The production probe mounts the actual operator page or visitor chat panel with a local fixture. Runs alternate baseline and optimized variants. Chromium uses 1280×800 for the operator and 390×844 for the visitor. Each of five loaded sizes has three paired repetitions. Each interface receives eight ordered appends at the bottom, one append while scrolled away, one prepend of 50 rows, ten scroll steps, and one duplicate. Every seventh message has multiline content. The probe verifies the exact ordered IDs, sequences and contents in the source store. The virtual viewport is checked for bottom following, limited DOM, scroll anchoring, and offscreen behavior. Network correctness is tested separately by the existing local PostgreSQL/Playwright suite, with exact-window traversal for pagination and reconnect. This fixture benchmark does not include socket latency.

Initial rendering measures store seed dispatch through two animation frames. Dispatch-to-DOM is dispatch to the observer seeing the exact new message. For offscreen messages only the state duration is required. Prepend and scroll include frame waits, so they are not pure CPU measurements. Browser CPU and heap are aggregate CDP script deltas and unforced heap snapshots. Long tasks come from the browser PerformanceObserver. Percentiles use nearest rank over each run, so p95 and p99 with eight appends may be the same sample. Instrumentation and host scheduling can affect timings. See the commit and environment files for exact provenance.

## Reproduction

The runners assume the optimization worktree path used in `build.sh`, `run.sh`, `regression.sh`, and `check-notifications.sh`. Update those paths if the checkout moves. Use Node 22.21.1, the committed lockfile, the installed Playwright Chromium, and isolated PostgreSQL 18.6 for regressions. From a fresh copy of the runner directory with no `status.tsv`, run:

```bash
bash regression.sh > regression.log 2>&1
bash build.sh baseline > baseline-build.log 2>&1
bash build.sh optimized > optimized-build.log 2>&1
bash run.sh > benchmark.log 2>&1
python3 summarize.py > summary.tsv
bash check-notifications.sh > notification-check.log 2>&1
```

The build runner inserts the same probe into each temporary archive and shares the installed workspace dependency tree. The baseline uses its own source and does not import the virtualizer. The benchmark driver executes against the local production frontend only. A separate correctness probe verifies that seeding, prepending, scrolling, and a duplicate do not create extra notification-source events. The probe does not test audible playback or screen-reader announcements. Earlier regression attempts and the pre-matrix smoke run are preserved separately.
