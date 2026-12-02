#!/bin/bash
set -eu
e=$(cd "$(dirname "$0")" && pwd)
cd "$e/../../../.."
export OPERATOR_SECRET="$(openssl rand -hex 32)"
export POSTGRES_PASSWORD="$(openssl rand -hex 24)"
export BIND_ADDRESS=127.0.0.1
export BACKEND_PORT=43301 FRONTEND_PORT=43300
export NEXT_PUBLIC_API_URL=http://127.0.0.1:43301 FRONTEND_URL=http://127.0.0.1:43300
export SMOKE_API_URL=$NEXT_PUBLIC_API_URL SMOKE_FRONTEND_URL=$FRONTEND_URL
project="${AUDIT_COMPOSE_PROJECT:?Run via bootstrap.sh}"
cleanup() {
  docker compose -f compose.yaml -f "$e/compose18.override.yaml" -p "$project" logs --no-color > "$e/compose18-services.log" 2>&1 || :
  docker compose -f compose.yaml -f "$e/compose18.override.yaml" -p "$project" down > "$e/compose18-down.log" 2>&1 || :
}
trap cleanup EXIT
docker compose -f compose.yaml -f "$e/compose18.override.yaml" -p "$project" up --build -d --wait --wait-timeout 240 > "$e/compose18-up.log" 2>&1
docker compose -f compose.yaml -f "$e/compose18.override.yaml" -p "$project" exec -T postgres psql -U chat -d chat -Atc 'SELECT version()' > "$e/compose18-postgres.txt"
docker compose -f compose.yaml -f "$e/compose18.override.yaml" -p "$project" exec -T backend node --version > "$e/compose18-node.txt"
node scripts/compose-smoke.cjs > "$e/compose18-smoke.log" 2>&1
