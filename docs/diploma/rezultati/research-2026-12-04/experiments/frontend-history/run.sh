#!/bin/bash
set -euo pipefail
out=$(cd "$(dirname "$0")" && pwd)
cd "$out"
export WORKTREE=/path/to/research-user/Documents/Live-Chat-Support-Demo-send-authorization
export PATH="$HOME/.nvm/versions/node/v22.21.1/bin:$PATH"
test ! -e status.tsv
pid=
stop() { if [[ -n "$pid" ]]; then kill "$pid" 2>/dev/null || :; wait "$pid" 2>/dev/null || :; pid=; fi; }
trap stop EXIT
{
  date -u; node -v; sw_vers; uname -m; sysctl hw.logicalcpu hw.memsize machdep.cpu.brand_string
  cat baseline-sha.txt optimized-sha.txt
} > environment.txt
for size in 50 500 1000 5000 10000; do
  for rep in 1 2 3; do
    if ((rep%2)); then order=(baseline optimized); else order=(optimized baseline); fi
    for variant in "${order[@]}"; do
      dir=$(cat "build-roots/$variant")
      f="$size-$rep-$variant"
      (
        cd "$dir/frontend"
        exec node ../node_modules/next/dist/bin/next start --hostname 127.0.0.1 --port 43610
      ) > "$f.server.log" 2>&1 &
      pid=$!
      for ((i=0;i<60;i++)); do
        if curl --noproxy '*' -fsS --max-time 1 http://127.0.0.1:43610/history-probe >/dev/null 2>&1; then break; fi
        kill -0 "$pid"
        sleep .2
      done
      if node benchmark.cjs "$size" "$rep" "$variant" "$f.json" > "$f.driver.log" 2>&1; then code=0; else code=$?; fi
      stop
      printf '%s\t%s\t%s\t%s\n' "$size" "$rep" "$variant" "$code" | tee -a status.tsv
      if [[ "$code" != 0 ]]; then exit "$code"; fi
    done
  done
done
