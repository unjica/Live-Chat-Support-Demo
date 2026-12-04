#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"
for ((i=0;i<48;i++)); do
  if grep -q '^server stopped' regression.log; then break; fi
  sleep 5
done
grep -q '7 passed' playwright.log
grep -q 'prerendered as static content' optimized-build.log
grep -q 'prerendered as static content' baseline-build.log
bash run.sh > benchmark.log 2>&1
