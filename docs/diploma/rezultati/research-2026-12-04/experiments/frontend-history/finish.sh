#!/bin/bash
set -euo pipefail
out=$(cd "$(dirname "$0")" && pwd)
cd "$out"
while ! grep -q '^server stopped' regression.log; do sleep 5; done
grep -q '7 passed' playwright.log
export PATH="$HOME/.nvm/versions/node/v22.21.1/bin:$PATH"
export WORKTREE=/path/to/research-user/Documents/Live-Chat-Support-Demo-send-authorization
if [[ "$(stat -f %m 10000-3-optimized.json)" -ge "$(stat -f %m regression-init.log)" ]]; then
  mkdir overlap-attempt
  mv 10000-3-optimized.* overlap-attempt/
  cp status.tsv overlap-attempt/
  awk -F '\t' '!($1==10000 && $2==3 && $3=="optimized")' status.tsv > status-retry.tsv
  mv status-retry.tsv status.tsv
  dir=$(cat build-roots/optimized)
  (cd "$dir/frontend"; exec node ../node_modules/next/dist/bin/next start --hostname 127.0.0.1 --port 43610) > 10000-3-optimized.server.log 2>&1 &
  pid=$!
  trap 'kill "$pid" 2>/dev/null || :; wait "$pid" 2>/dev/null || :' EXIT
  for ((i=0;i<60;i++)); do
    if curl --noproxy '*' -fsS --max-time 1 http://127.0.0.1:43610/history-probe >/dev/null 2>&1; then break; fi
    sleep .2
  done
  node benchmark.cjs 10000 3 optimized 10000-3-optimized.json > 10000-3-optimized.driver.log 2>&1
  printf '10000\t3\toptimized\t0\n' >> status.tsv
fi
python3 summarize.py > summary.txt
