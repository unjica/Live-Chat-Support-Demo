#!/bin/bash
set -euo pipefail
harness=$(cd "$(dirname "$0")" && pwd)
out="$harness"
profile=0
if [[ "${1:-}" == resources ]]; then
  out="$harness/resources-followup"
  mkdir -p "$out"
  profile=1
fi
test ! -e "$out/status.tsv"
benchmark_begin=$SECONDS
src="${AUDIT_SOURCE:?Use the audited f953eb3 checkout with build and installed dependencies}"
pg="${PG18_BIN:?Use the PostgreSQL 18.6 binary directory}"
test "$(node -v)" = v22.21.1
test "$("$pg/postgres" --version | awk '{print $3}')" = 18.6
test "$(git -C "$src" rev-parse HEAD)" = f953eb334493c1f70465966ec5c0e9e250b7f227
git -C "$src" diff --quiet HEAD -- backend package-lock.json package.json
for key in DATABASE_URL API_URL FRONTEND_URL NEXT_PUBLIC_API_URL WS_URL HTTP_PROXY HTTPS_PROXY ALL_PROXY http_proxy https_proxy all_proxy; do
  value="${!key:-}"
  if [[ -n "$value" ]] && ! node -e 'try{process.exit(["127.0.0.1","localhost","[::1]"].includes(new URL(process.argv[1]).hostname)?0:1)}catch{process.exit(1)}' "$value"; then
    echo "Remote or invalid endpoint in $key; aborting" >&2; exit 1
  fi
done
# Work outside every application checkout so Nest cannot find a project .env.
run=$(mktemp -d /private/tmp/live-chat-scale.XXXXXXXX)
mkdir "$run/socket"
cd "$run"
"$pg/initdb" -D "$run/pgdata" -U bench -A trust --locale=C.UTF-8 --encoding=UTF8 > "$out/initdb.log"
"$pg/pg_ctl" -D "$run/pgdata" -l "$out/postgres.log" -o "-h 127.0.0.1 -p 55519 -k '$run/socket'" -w start
backend=
cleanup() {
  if [[ -n "$backend" ]]; then kill "$backend" 2>/dev/null || :; wait "$backend" 2>/dev/null || :; fi
  "$pg/pg_ctl" -D "$run/pgdata" -w stop > "$out/cluster-stop.log" 2>&1 || :
}
trap cleanup EXIT
safe=(env -i "PATH=$PATH" "HOME=$HOME" "TMPDIR=${TMPDIR:-/tmp}" NODE_ENV=production HOST=127.0.0.1 PORT=43519 FRONTEND_URL=http://127.0.0.1:43520 CLIENT_IP_HEADER=x-real-ip)
{
 date -u; sw_vers; uname -m; sysctl hw.model machdep.cpu.brand_string hw.logicalcpu hw.memsize vm.swapusage
 node -v; git -C "$src" rev-parse HEAD
 "$pg/psql" -X -h "$run/socket" -p 55519 -U bench -d postgres -c 'SELECT version()' -c 'SHOW listen_addresses' -c 'SHOW max_connections'
 memory_pressure -Q; vm_stat | grep -E '^Swap'
} > "$out/environment.txt"
runlevel() {
  kind=$1 size=$2
  db="${kind}_$size"
  file="$out/$kind-$size"
  "$pg/createdb" -h "$run/socket" -p 55519 -U bench "$db" || return 4
  url="postgresql://bench@127.0.0.1:55519/$db"
  test "$("$pg/psql" -X "$url" -Atc 'SHOW data_directory')" = "$run/pgdata" || return 4
  secret=$(openssl rand -hex 32)
  "$pg/psql" -X "$url" -v ON_ERROR_STOP=1     -f "$src/backend/prisma/migrations/202610230001_init/migration.sql"     -f "$src/backend/prisma/migrations/202610270001_operator_last_read/migration.sql" > "$file.migrations.log" || return 4
  "${safe[@]}" "DATABASE_URL=$url" "OPERATOR_SECRET=$secret" node "$src/backend/dist/main.js" > "$file.server.log" 2>&1 &
  backend=$!
  local ready=0
  for ((probe=0;probe<50;probe++)); do
    kill -0 "$backend" 2>/dev/null || break
    if curl --noproxy '*' -fsS --max-time 1 http://127.0.0.1:43519 > "$file.health.json" 2>/dev/null; then ready=1; break; fi
    sleep .2
  done
  local code=1
  if [[ "$ready" == 1 ]]; then
    if "${safe[@]}" "DATABASE_URL=$url" "OPERATOR_SECRET=$secret" "BENCH_SOURCE=$src" "BACKEND_PID=$backend" "PG18_BIN=$pg"       "RESOURCE_PROFILE=$profile" "STAGE_SECONDS=$((1800-SECONDS+benchmark_begin))" node "$harness/benchmark.cjs" "$kind" "$size" "$file" > "$file.driver.log" 2>&1; then code=0; else code=$?; fi
  fi
  kill "$backend" 2>/dev/null || :
  wait "$backend" 2>/dev/null || :
  backend=
  printf '%s\t%s\t%s\n' "$kind" "$size" "$code" | tee -a "$out/status.tsv"
  return "$code"
}
for kind in throughput visitors history; do
  case "$kind" in
    throughput) levels=(100 500 1000 2500 5000 10000) ;;
    visitors) levels=(100 250 500 750 1000) ;;
    history) levels=(10000 50000 100000) ;;
  esac
  if [[ "$profile" == 1 ]]; then levels=("${levels[${#levels[@]}-1]}"); fi
  for size in "${levels[@]}"; do
    if (( SECONDS - benchmark_begin >= 1800 )); then exit 4; fi
    if runlevel "$kind" "$size"; then :; else
      code=$?
      if [[ "$code" == 4 ]]; then exit 4; fi
      break
    fi
  done
done
