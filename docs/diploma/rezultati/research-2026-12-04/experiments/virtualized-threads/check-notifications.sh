#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"
export WORKTREE=/path/to/research-user/Documents/Live-Chat-Support-Demo-send-authorization
export PATH="$HOME/.nvm/versions/node/v22.21.1/bin:$PATH"
dir=$(cat build-roots/optimized)
(
  cd "$dir/frontend"
  exec node ../node_modules/next/dist/bin/next start --hostname 127.0.0.1 --port 43610
) > notification-check.server.log 2>&1 &
pid=$!
trap 'kill "$pid" 2>/dev/null || :; wait "$pid" 2>/dev/null || :' EXIT
for ((i=0;i<60;i++)); do
  if curl --noproxy '*' -fsS --max-time 1 http://127.0.0.1:43610/history-probe >/dev/null 2>&1; then break; fi
  kill -0 "$pid"
  sleep .2
done
node notification-check.cjs
