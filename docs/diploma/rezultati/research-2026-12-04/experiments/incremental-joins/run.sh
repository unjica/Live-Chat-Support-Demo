#!/bin/bash
set -euo pipefail
out=$(cd "$(dirname "$0")" && pwd)
cd "$out"
src="${AUDIT_SOURCE:?Use the audited backend worktree}"
test "$(node -v)" = v22.21.1
test "$(docker context show)" = desktop-linux
test "$(docker info --format '{{.Architecture}}/{{.CgroupVersion}}')" = aarch64/2
test "$(git -C "$src" rev-parse HEAD)" = f953eb334493c1f70465966ec5c0e9e250b7f227
if [[ "${ONLY_HIGH_FANOUT:-0}" == 1 ]]; then
  ! grep -q $'^10000\t2\t' status.tsv
else
  test ! -e status.tsv
fi
opt=/path/to/research-user/Documents/Live-Chat-Support-Demo-send-authorization
builds="$out/builds"
test -e "$builds/baseline/main.js"
test -e "$builds/optimized/main.js"
api=sha256:08ec09f54c25558055b8a84f16fd9efc1cdf3b9328d3198543843e0853cd594d
pg=sha256:9ba53c7d41ea093baf5c1ba635ba5434c4f979880527d49bb7d9237d3193085b
for img in "$api" "$pg"; do
  test "$(docker image inspect "$img" --format '{{.Os}}/{{.Architecture}}')" = linux/arm64
done
for key in DATABASE_URL API_URL FRONTEND_URL NEXT_PUBLIC_API_URL WS_URL HTTP_PROXY HTTPS_PROXY ALL_PROXY http_proxy https_proxy all_proxy; do
  value="${!key:-}"
  if [[ -n "$value" ]] && ! node -e 'try{process.exit(["127.0.0.1","localhost","[::1]"].includes(new URL(process.argv[1]).hostname)?0:1)}catch{process.exit(1)}' "$value"; then
    echo "Remote or invalid endpoint in $key; aborting" >&2; exit 1
  fi
done
stem=chat-vertical-$(openssl rand -hex 4)
network=$stem
dbhost=$stem-db
backend=
sampler=
cleanup_backend() {
  if [[ -n "$backend" ]]; then docker rm -f "$backend" >/dev/null 2>&1 || :; fi
  if [[ -n "$sampler" ]]; then wait "$sampler" 2>/dev/null || :; fi
  backend=; sampler=
}
cleanup() {
  cleanup_backend
  docker logs "$dbhost" > postgres.log 2>&1 || :
  docker rm -fv "$dbhost" >/dev/null 2>&1 || :
  docker network rm "$network" >/dev/null 2>&1 || :
}
trap cleanup EXIT
docker network create --driver bridge --opt com.docker.network.bridge.enable_ip_masquerade=false "$network" > network-id.txt
pw=$(openssl rand -hex 20)
secret=$(openssl rand -hex 32)
docker run -d --pull never --platform linux/arm64 --name "$dbhost" --network "$network" --network-alias bench-pg \
  --cpus 2 --memory 2g --memory-swap 2g -p 127.0.0.1:55519:5432 \
  -e "POSTGRES_PASSWORD=$pw" -e POSTGRES_USER=bench "$pg" \
  -c shared_buffers=128MB -c max_connections=100 -c shared_preload_libraries=pg_stat_statements -c pg_stat_statements.track=top > db-container-id.txt
for ((i=0;i<60;i++)); do
  if docker exec "$dbhost" pg_isready -h 127.0.0.1 -U bench >/dev/null 2>&1; then break; fi
  sleep .2
done
docker exec "$dbhost" pg_isready -h 127.0.0.1 -U bench
{
  date -u; docker context show; docker info --format '{{.Architecture}} CPUs={{.NCPU}} RAM_bytes={{.MemTotal}} cgroup={{.CgroupVersion}}'
  docker image inspect "$api" "$pg" --format '{{.Id}} {{.Os}}/{{.Architecture}}'
  cat "$out/baseline-sha.txt" "$out/optimized-sha.txt"; node -v
  docker run --rm --pull never --network none --entrypoint node "$api" -v
  docker exec "$dbhost" psql -X -U bench -d postgres -Atc 'SELECT version()' -c 'SHOW max_connections' -c 'SHOW shared_buffers'
  docker inspect "$dbhost" --format 'DB NanoCPUs={{.HostConfig.NanoCpus}} memory={{.HostConfig.Memory}} swap={{.HostConfig.MemorySwap}} ports={{json .HostConfig.PortBindings}}'
  docker network inspect "$network" --format 'Internal={{.Internal}} driver={{.Driver}} options={{json .Options}}'
} > "$(if [[ "${ONLY_HIGH_FANOUT:-0}" == 1 ]]; then echo high-fanout-environment.txt; else echo environment.txt; fi)"
test "$(docker network inspect "$network" --format '{{index .Options "com.docker.network.bridge.enable_ip_masquerade"}}')" = false
# Loopback host driver. The backend reaches only its peer on the dedicated Docker bridge with masquerading disabled.
safe=(env -i "PATH=$PATH" "HOME=$HOME" FRONTEND_URL=http://127.0.0.1:43520)
start=$SECONDS
limit=4
for seed in 100 1000 10000; do
  for operators in 0 2; do
    if [[ "${ONLY_HIGH_FANOUT:-0}" == 1 ]] && [[ "$seed/$operators" != 10000/2 ]]; then continue; fi
    if [[ "$operators" == 0 ]]; then pair=(baseline optimized); else pair=(optimized baseline); fi
    for index in 0 1 2 3 4 5; do
      version=${pair[$(((index+index/2)%2))]}
      rep=$((index/2+1))
      if (( SECONDS-start>=3600 )); then exit 4; fi
      db="join_${seed}_${operators}_$index"
      f="$out/$seed-$operators-$rep-$version"
    docker exec "$dbhost" createdb -U bench "$db"
    {
      cat "$src/backend/prisma/migrations/202610230001_init/migration.sql"
      cat "$src/backend/prisma/migrations/202610270001_operator_last_read/migration.sql"
      echo "CREATE EXTENSION pg_stat_statements;"
      printf "INSERT INTO public.\"Conversation\" (id, \"visitorId\", \"tokenHash\", \"createdAt\") SELECT md5('c'||i)::uuid::text, md5('v'||i)::uuid::text, md5('t'||i), now()-i*interval '1 second' FROM generate_series(1,%s) i;\n" "$seed"
      printf "INSERT INTO public.\"Message\" (id, \"conversationId\", \"clientMessageId\", \"senderId\", content, \"createdAt\") SELECT md5('m'||i)::uuid::text, md5('c'||i)::uuid::text, md5('r'||i)::uuid::text, md5('v'||i)::uuid::text, repeat('seed ',16), now()-i*interval '1 second' FROM generate_series(1,%s) i;\n" "$seed"
    } | docker exec -i "$dbhost" psql -X -U bench -d "$db" -v ON_ERROR_STOP=1 > "$f.migrations.log" 2>&1
    backend=$stem-api
    docker run -d --pull never --platform linux/arm64 --name "$backend" --network "$network" \
      --mount "type=bind,source=$builds/$version,target=/app/backend/dist,readonly" \
      --mount "type=bind,source=$out/monitor.cjs,target=/audit-monitor.cjs,readonly" -e NODE_OPTIONS=--require=/audit-monitor.cjs \
      --cpus "$limit" --memory "${limit}g" --memory-swap "${limit}g" \
      -p 127.0.0.1:43519:3001 -e FRONTEND_URL=http://127.0.0.1:43520 -e CLIENT_IP_HEADER=x-real-ip \
      -e "OPERATOR_SECRET=$secret" -e "DATABASE_URL=postgresql://bench:$pw@bench-pg:5432/$db?connection_limit=31" \
      "$api" > "$f.container-id.txt"
    docker inspect "$backend" --format 'NanoCPUs={{.HostConfig.NanoCpus}} memory={{.HostConfig.Memory}} swap={{.HostConfig.MemorySwap}} ports={{json .HostConfig.PortBindings}}' > "$f.limits.txt"
    ready=0
    for ((i=0;i<40;i++)); do
      if curl --noproxy '*' -fsS --max-time 1 http://127.0.0.1:43519 > "$f.health.json" 2>/dev/null; then ready=1; break; fi
      sleep .2
    done
    code=1
    if [[ "$ready" == 1 ]]; then
      docker exec "$backend" sh -c 'cat /sys/fs/cgroup/cpu.max /sys/fs/cgroup/memory.max /sys/fs/cgroup/memory.swap.max' >> "$f.limits.txt"
      docker exec -i "$backend" sh -s < sample.sh > "$f.cgroup.tsv" 2>"$f.sampler.log" &
      sampler=$!
      if "${safe[@]}" "DATABASE_URL=postgresql://bench:$pw@127.0.0.1:55519/$db?connection_limit=31" \
        "OPERATOR_SECRET=$secret" "BENCH_SOURCE=$src" "BENCH_VERSION=$version" "BENCH_DRAIN_BARRIER=${ONLY_HIGH_FANOUT:-0}" node --max-old-space-size=4096 benchmark-docker.cjs "$seed" "$operators" "$f" > "$f.driver.log" 2>&1; then code=0; else code=$?; fi
    fi
    docker inspect "$backend" --format '{{json .State}}' > "$f.state.json"
    docker logs "$backend" > "$f.server.log" 2>&1
    cleanup_backend
    docker exec "$dbhost" dropdb -U bench "$db"
    printf '%s\t%s\t%s\t%s\t%s\n' "$seed" "$operators" "$rep" "$version" "$code" | tee -a status.tsv
    if [[ "$code" == 4 ]]; then exit "$code"; fi
    done
  done
done
