#!/bin/bash
set -eu
e=$(cd "$(dirname "$0")" && pwd)
source "$e/isolated-db.sh"
a=$(cd "$e/../../../../.." && pwd)
cd "$a/controlled"
test "$(node -v)" = v22.21.1
pg="${PG18_BIN:?Set PG18_BIN to PostgreSQL 18.6 bin directory}"
export FRONTEND_URL=http://localhost:3000 NODE_ENV=production HOST=127.0.0.1 PORT=43202
export OPERATOR_SECRET="$(openssl rand -hex 32)"
unset CLIENT_IP_HEADER TRUST_PROXY_HOPS
run() {
  export AUDIT_PHASE=$1 AUDIT_SIZE=$2 AUDIT_VARIANT=$3
  local index=$4
  local db=controlled_${1}_${2}_${3}_${4}
  local file="$e/controlled-$1-$2-$3-$4"
  export AUDIT_RAW="$file.jsonl"
  "$pg/createdb" -h "$a/socket" -p 55486 "$db"
  export DATABASE_URL="postgresql://$(id -un)@127.0.0.1:55486/$db"
  "$pg/psql" -X "$DATABASE_URL" -Atc 'SHOW server_version' > "$file.postgres"
  npm run db:migrate -w backend > "$file.migrate.log" 2>&1
  if [ "$AUDIT_PHASE" = profile ]; then export AUDIT_SQL=1; else export AUDIT_SQL=0; fi
  node backend/dist/main.js > "$file.server.log" 2>&1 &
  local pid=$!
  trap 'kill "$pid" 2>/dev/null || :' EXIT
  local ready=0
  for ((n=0;n<100;n++)); do
    if ! kill -0 "$pid" 2>/dev/null; then break; fi
    if curl --max-time 1 -fsS http://127.0.0.1:43202 > /dev/null 2>&1; then ready=1; break; fi
    sleep .1
  done
  local code=1
  if [ "$ready" = 1 ]; then
    if /usr/bin/time -lp node controlled-traversal.cjs > "$file.stdout" 2> "$file.stderr"; then code=0; else code=$?; fi
    ps -o pid,pcpu,rss,time -p "$pid" > "$file.server-resources" || :
  fi
  printf '%s\t%s\t%s\t%s\t%s\n' "$AUDIT_PHASE" "$AUDIT_SIZE" "$AUDIT_VARIANT" "$index" "$code" >> "$e/controlled-status.tsv"
  kill "$pid" 2>/dev/null || :
  wait "$pid" 2>/dev/null || :
  trap - EXIT
  return "$code"
}
sizes=(5 50 500 5000 10000)
orders=(ABC BCA CAB CBA ACB BAC)
case "${1:-}" in
  gate) for size in "${sizes[@]}"; do for variant in A B C; do run gate "$size" "$variant" 0; done; done ;;
  traversal)
    test "$(awk '$1=="gate" && $5==0 {n++} END{print n+0}' "$e/controlled-status.tsv")" -ge 15
    for block in 0 1 2 3 4 5; do
      for offset in 0 1 2 3 4; do
        size=${sizes[$(((offset+block)%5))]}
        order=${orders[$block]}
        for n in 0 1 2; do run traversal "$size" "${order:$n:1}" "$((block+1))" || :; done
      done
    done ;;
  profile) for size in "${sizes[@]}"; do for variant in A B C; do run profile "$size" "$variant" 0 || :; done; done ;;
  *) exit 2 ;;
esac
