#!/bin/bash
set -euo pipefail
out=$(cd "$(dirname "$0")" && pwd)
work=/path/to/research-user/Documents/Live-Chat-Support-Demo-send-authorization
export PATH="$HOME/.nvm/versions/node/v22.21.1/bin:$PATH"
mkdir -p "$out/build-roots"
for variant in baseline optimized; do
  dir=$(mktemp -d "/private/tmp/chat-history-$variant.XXXXXXXX")
  printf '%s\n' "$dir" > "$out/build-roots/$variant"
  if [[ "$variant" == baseline ]]; then
    git -C "$work" archive "$(cat "$out/baseline-sha.txt")" | tar -xf - -C "$dir"
  else
    git -C "$work" archive HEAD | tar -xf - -C "$dir"
  fi
  cp -cR "$work/node_modules" "$dir/node_modules"
  mkdir "$dir/frontend/src/app/history-probe"
  cp "$out/probe-page.tsx" "$dir/frontend/src/app/history-probe/page.tsx"
  (cd "$dir" && NEXT_PUBLIC_API_URL=http://127.0.0.1:43519 npm run build -w frontend) > "$out/$variant-build.log" 2>&1
done
