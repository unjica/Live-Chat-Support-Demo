# Reproduction and stage checkpoints

Run on the physical Mac with native arm64 Node 22.21.1 and PostgreSQL 18.6. Source HEAD is f953eb334493c1f70465966ec5c0e9e250b7f227. The checked remote ref returned the same SHA. The archived November deployment used 18914b759576be06e8c426bc4a504fb92911c64a. The only tracked diff is the addition of two archived evidence files. Source history alone cannot verify the currently-serving Railway image or Vercel artifact.

## Run the audit from a clone

Check out the evidence commit in a Git clone with the October and November history available. Put native Node 22.21.1 on PATH, set PG18_BIN to the directory containing the PostgreSQL 18.6 server binaries, and have npm, Git, Bash, Python 3, OpenSSL, curl and ripgrep available. The process resource captures use macOS time and ps. Use a local Docker Desktop context for the Compose stages. The isolated run requires free loopback ports 43100, 43101, 43201, 43202, 43300, 43301 and 55486.

Run from the clone root:

```bash
bash docs/diploma/rezultati/2026-12-02/bootstrap.sh native
bash docs/diploma/rezultati/2026-12-02/bootstrap.sh compose
bash docs/diploma/rezultati/2026-12-02/bootstrap.sh compose18
bash docs/diploma/rezultati/2026-12-02/bootstrap.sh replay
bash docs/diploma/rezultati/2026-12-02/bootstrap.sh controlled
```

Pass `all` for one run containing all local stages. Each invocation creates a fresh run directory and writes evidence to the dated folder in its detached final worktree. The bootstrap creates and stops its own loopback PostgreSQL cluster. Migration and benchmark scripts verify the native server's version and data directory on both the isolated socket and TCP before connecting. Compose uses a generated project name, fresh volumes, and generated synthetic credentials.

The replay stages create detached October and November worktrees. The three historical/application builds use the untouched source and locked npm dependencies. The October worktree gets the unchanged November harness because the original harness first appeared one commit after the October application SHA. The controlled worktree receives only [controlled.patch](controlled.patch). Production application source is outside the experiment.

The native stage runs the existing regression suite and then the separate 6,002-missed-message case. The replay stage builds the strengthened harness and runs the historical replay and both final harnesses. The controlled stage runs correctness first, primary timing second, and separate SQL profiling and exhaustive traversal last. Run stages serially, keep raw observations and status files when rerunning, and use a fresh run directory and fresh databases for each attempt.

For profile traversal, the thread starts with the assigned history size and gains 32 live messages first. The traversal validates persisted message identities and explicit page ordering. A and B are controlled variants built from the current revision. A acknowledges the newest sequence offered by its combined history request, using the same read persistence routine as the other variants. B uses full retrieval with separate read. C uses 50-message pages with separate read. Gate comparisons cover delivery identity, exact full-history identities, persisted read watermark, stale acknowledgements, and rejection of an unoffered watermark. A's combined request acknowledges the server-offered history before the client receives an ACK. B and C can explicitly acknowledge after receipt. Accordingly these variants establish convergent read state for successful workflows, with a different acknowledgement boundary in failure cases. This is a real semantic distinction and a limit on equivalence.

The baseline workflow measures the initial open through a persisted read marker, and each subsequent live send through a persisted new read marker. A retrieves full history again during each update, B and C send a read-only ACK for the update. Client-observed ACKs, actual read processing duration within A, and flow totals are distinct measurements. The byte counts are serialized JSON application ACK bodies (and the operator's delivery body separately). They exclude profiling fields, transport framing, compression, and other broadcasts. History rows include the cursor lookahead. CPU and memory records are driver peak/cumulative values and point-in-time backend values. They are not database utilization or isolated operation-level CPU estimates.

The separate repeated full-reconstruction stage uses controlled-traversal.cjs and controlled-traversal.sh traversal. It warms history once, clears the read marker, and opens a fresh operator socket before measuring the assigned workflow across six balanced blocks. All variants verify full ordered identities and the persisted marker. The measured wall time includes actual server retry delays. The successful ACK totals and raw rejects are recorded separately. It is distinct from the SQL logging profile after the live workload.

## Provenance commands

The provider commands below are read-only and use the user's pre-existing CLI authorization. Output records retain deployment identifiers, status, timestamps and Git metadata only.

```bash
git ls-remote origin refs/heads/main
git diff --name-status 18914b759576be06e8c426bc4a504fb92911c64a f953eb334493c1f70465966ec5c0e9e250b7f227
gh run view 46091691995 -R unjica/Live-Chat-Support-Demo --json headSha,status,conclusion,jobs
gh run view 46091691995 -R unjica/Live-Chat-Support-Demo --log
vercel inspect live-chat.tacko.io --scope unjicas-projects --timeout 15s --json
vercel api /v13/deployments/dpl_6d1uDyfCJHhppYtu2Eb9bokq83r4 --scope unjicas-projects -X GET
railway deployment list --project 17ed2826-8de2-4272-97d3-fabad379b37c --environment production --service backend-v2 --limit 3 --json
for url in https://live-chat.tacko.io/ https://live-chat.tacko.io/admin https://live-chat.tacko.io/visitor https://backend-v2-production-1ea6.up.railway.app/; do
  curl -fsS --max-time 15 -o /dev/null -w '%{url_effective} %{http_code} TLS_verify=%{ssl_verify_result}\n' "$url"
done
curl -fsS --max-time 15 https://backend-v2-production-1ea6.up.railway.app/
```

Validate the published evidence from the dated folder with `python3 verify-evidence.py`. That script verifies the recorded December evidence. The bootstrap writes its new results separately and does not overwrite the published record.
