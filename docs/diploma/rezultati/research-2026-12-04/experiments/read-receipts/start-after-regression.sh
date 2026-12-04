#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"
for ((i=0;i<48;i++)); do
  if grep -q '^server stopped' regression.log; then break; fi
  sleep 5
done
grep -q '7 passed' playwright.log
grep -q '^server stopped' regression.log
w=/path/to/research-user/Documents/Live-Chat-Support-Demo-send-authorization
git -C "$w" diff --check
git -C "$w" diff > optimization.patch
git -C "$w" add backend/src/chat.gateway.ts backend/src/chat.service.ts backend/test/chat.spec.ts frontend/src/lib/socket.ts frontend/src/store/chatStore.ts e2e/chat.spec.ts
git -C "$w" commit -qm 'perf: coalesce read receipts and suppress unchanged updates'
git -C "$w" rev-parse HEAD > optimized-sha.txt
mkdir -p builds/baseline builds/optimized
cp -R ../incremental-joins/builds/optimized/. builds/baseline/
cp -R "$w/backend/dist/." builds/optimized/
shasum -a 256 builds/{baseline,optimized}/*.js > build-checksums.txt
export PATH="$HOME/.nvm/versions/node/v22.21.1/bin:$PATH" AUDIT_SOURCE=/private/tmp/live-chat-audit.bwJuRtYh/final
(cd "$w" && NEXT_PUBLIC_API_URL=http://127.0.0.1:43519 npm run build -w frontend) > optimized-frontend-build.log 2>&1
bash run.sh > run.log 2>&1
