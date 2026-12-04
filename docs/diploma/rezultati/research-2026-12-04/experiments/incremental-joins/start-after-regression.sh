#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"
for ((i=0;i<48;i++)); do
  if grep -q '^server stopped' regression.log; then break; fi
  sleep 5
done
grep -q '6 passed' playwright.log
grep -q '^server stopped' regression.log
w=/path/to/research-user/Documents/Live-Chat-Support-Demo-send-authorization
git -C "$w" diff --check
git -C "$w" diff > optimization.patch
git -C "$w" add backend/src/chat.gateway.ts backend/src/chat.service.ts backend/test/chat.spec.ts frontend/src/lib/socket.ts frontend/src/store/chatStore.ts e2e/chat.spec.ts
git -C "$w" commit -qm 'perf: update operator conversation lists incrementally'
git -C "$w" rev-parse HEAD > optimized-sha.txt
mkdir -p builds/baseline builds/optimized
cp -R ../send-authorization/builds/optimized/. builds/baseline/
cp -R "$w/backend/dist/." builds/optimized/
shasum -a 256 builds/{baseline,optimized}/*.js > build-checksums.txt
export PATH="$HOME/.nvm/versions/node/v22.21.1/bin:$PATH" AUDIT_SOURCE=/private/tmp/live-chat-audit.bwJuRtYh/final
bash run.sh > run.log 2>&1
