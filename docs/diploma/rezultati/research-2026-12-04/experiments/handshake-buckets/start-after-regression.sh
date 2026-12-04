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
git -C "$w" add backend/src/main.ts backend/src/handshake-buckets.ts backend/test/security.spec.ts
git -C "$w" commit -qm 'perf: index handshake bucket expirations'
git -C "$w" rev-parse HEAD > optimized-sha.txt
export PATH="$HOME/.nvm/versions/node/v22.21.1/bin:$PATH" AUDIT_SOURCE=/private/tmp/live-chat-audit.bwJuRtYh/final
b=$(mktemp -d /private/tmp/handshake-baseline.XXXXXXXX)
git -C "$w" archive "$(cat baseline-sha.txt)" backend | tar -xf - -C "$b"
ln -s "$w/node_modules" "$b/node_modules"
"$w/node_modules/.bin/tsc" -p "$b/backend/tsconfig.json"
mkdir -p builds/baseline builds/optimized
cp -R "$b/backend/dist/." builds/baseline/
cp -R "$w/backend/dist/." builds/optimized/
shasum -a 256 builds/{baseline,optimized}/*.js > uninstrumented-builds.sha256
python3 instrument.py builds
node --check builds/baseline/main.js
node --check builds/optimized/main.js
node --check builds/optimized/handshake-buckets.js
shasum -a 256 builds/{baseline,optimized}/*.js > instrumented-builds.sha256
bash run.sh > run.log 2>&1
