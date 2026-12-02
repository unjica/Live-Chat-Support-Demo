#!/bin/bash
set -eu
e=$(cd "$(dirname "$0")" && pwd)
source "$e/isolated-db.sh"
cd "$e/../../../.."
test "$(node -v)" = v22.21.1
export NEXT_PUBLIC_API_URL=http://127.0.0.1:43101
export OPERATOR_SECRET="$(openssl rand -hex 32)"
export DATABASE_URL="postgresql://$(id -un)@127.0.0.1:55486/final_jest"
run() {
  name=$1
  shift
  if "$@" > "$e/$name.log" 2>&1; then code=0; else code=$?; fi
  printf '%s\t%s\n' "$name" "$code" >> "$e/native-status.tsv"
  return "$code"
}
run install npm ci
run migrate-jest npm run db:migrate -w backend
run lint npm run lint || :
run typecheck npm run typecheck || :
run build npm run build
run jest npm test || :
export DATABASE_URL="postgresql://$(id -un)@127.0.0.1:55486/final_browser"
run migrate-browser npm run db:migrate -w backend
run browsers npx --no-install playwright install chromium
run chromium-version node -e 'const {chromium}=require("playwright"); (async()=>{const browser=await chromium.launch(); console.log(browser.version(),chromium.executablePath()); await browser.close()})().catch(e=>{console.error(e);process.exitCode=1})'
run playwright npm run test:e2e || :
run bundle-scan bash -c '
set -e
test -d frontend/.next/static
if rg -l -F -e "$OPERATOR_SECRET" -e "$DATABASE_URL" -e localhost:3001 frontend/.next/static; then exit 1; fi
if rg -l "postgres(ql)?://|OPERATOR_SECRET|DATABASE_URL" frontend/.next/static; then exit 1; fi
rg -l -F "$NEXT_PUBLIC_API_URL" frontend/.next/static
'
