#!/bin/bash
set -eu
e=$(cd "$(dirname "$0")" && pwd)
a=$(cd "$e/../../../../.." && pwd)
export PATH="$HOME/.nvm/versions/node/v22.21.1/bin:$PATH"
test "$(node -v)" = v22.21.1
pg=PG18_BIN
export API_URL=http://127.0.0.1:43201 ORIGIN=http://localhost:3000
export FRONTEND_URL=$ORIGIN CLIENT_IP_HEADER=x-real-ip NODE_ENV=production HOST=127.0.0.1 PORT=43201
export OPERATOR_SECRET=[REDACTED_SYNTHETIC_OPERATOR_SECRET]
unset N_LATENCY VISITORS PER_VISITOR
for ref in 1114039 f7e5c08 final; do
  cd "$a/$ref"
  if [ "$ref" != final ]; then
    npm ci --include=dev > "$e/replay-install-$ref.log" 2>&1
    npm run build -w backend > "$e/replay-build-$ref.log" 2>&1
  fi
  mkdir -p scripts/bench
  if [ "$ref" = 1114039 ]; then cp "$a/final/scripts/bench/latency-and-concurrency.cjs" scripts/bench/; fi
  cmp "$a/final/scripts/bench/latency-and-concurrency.cjs" scripts/bench/latency-and-concurrency.cjs
  git rev-parse HEAD >> "$e/replay-revisions.txt"
  shasum -a 256 scripts/bench/latency-and-concurrency.cjs package-lock.json >> "$e/replay-revisions.txt"
done
run() {
  ref=$1
  run_number=$2
  label=$3
  harness=${4:-latency-and-concurrency.cjs}
  cd "$a/$ref"
  local db=bench_${ref}_${run_number}_${label}
  local file="$e/$label-$ref-$run_number"
  "$pg/createdb" -h "$a/socket" -p 55486 "$db"
  export DATABASE_URL="postgresql://$(id -un)@127.0.0.1:55486/$db"
  "$pg/psql" -X "$DATABASE_URL" -Atc 'SHOW server_version' > "$file.postgres"
  npm run db:migrate -w backend > "$file.migrate.log" 2>&1
  node backend/dist/main.js > "$file.server.log" 2>&1 &
  local pid=$!
  trap 'kill "$pid" 2>/dev/null || :' EXIT
  local ready=0
  for ((n=0;n<100;n++)); do
    if ! kill -0 "$pid" 2>/dev/null; then break; fi
    if curl --max-time 1 -fsS "$API_URL" > "$file.health.json" 2>/dev/null; then ready=1; break; fi
    sleep .1
  done
  local code=1
  if [ "$ready" = 1 ]; then
    if node "scripts/bench/$harness" > "$file.json" 2> "$file.stderr.log"; then code=0; else code=$?; fi
  fi
  printf '%s\t%s\t%s\t%s\n' "$label" "$ref" "$run_number" "$code" >> "$e/replay-status.tsv"
  kill "$pid" 2>/dev/null || :
  wait "$pid" 2>/dev/null || :
  trap - EXIT
}
for n in 1 2 3 4 5 6; do
  if ((n % 2)); then order=(1114039 f7e5c08); else order=(f7e5c08 1114039); fi
  for ref in "${order[@]}"; do run "$ref" "$n" historical; done
done
for n in 1 2 3 4 5 6; do run final "$n" original; done
for n in 1 2 3 4 5 6; do run final "$n" strengthened strengthened-audit.cjs; done
