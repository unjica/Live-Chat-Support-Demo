# Reproduce locally

Copy run.sh, benchmark.cjs, and summarize.py into a fresh output directory. Set AUDIT_SOURCE to an existing checkout of f953eb334493c1f70465966ec5c0e9e250b7f227 with the locked dependencies, generated Prisma Client, and backend production build. Put Node 22.21.1 on PATH and set PG18_BIN to the PostgreSQL 18.6 binary directory. No dependency installation was performed during this benchmark.

Run bash run.sh from the fresh directory. Optionally run bash run.sh resources for the highest levels with 500 ms process and database sampling, then python3 summarize.py. The optional profile writes separately. These stages must run sequentially.

Ensure ports 55519 and 43519 are free. The runner aborts on inherited remote endpoints, starts a new loopback-only database, validates its data directory over TCP, and starts the backend from a clean directory and allowlisted environment. Existing databases and globally configured services are outside the workload. Benchmarked stage deadlines are at most 180 seconds; the runner also checks a 30-minute cap. The exact rate-limit configuration and measurement boundaries are described in REPORT.md.

The initial execution used 5-second process sampling and retained the stopped cluster in its runtime directory. The final runner adds the separately recorded resource mode, tighter fail-closed checks, and short temporary paths for PostgreSQL Unix sockets. Keep logs and raw data if a stage aborts. The generated PostgreSQL directories are transient runtime state rather than benchmark evidence.
