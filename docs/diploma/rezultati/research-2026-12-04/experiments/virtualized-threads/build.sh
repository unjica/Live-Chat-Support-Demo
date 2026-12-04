#!/bin/bash
set -euo pipefail
out=$(cd "$(dirname "$0")" && pwd)
work=/path/to/research-user/Documents/Live-Chat-Support-Demo-send-authorization
export PATH="$HOME/.nvm/versions/node/v22.21.1/bin:$PATH"
variant=$1
mkdir -p "$out/build-roots"
dir=$(mktemp -d "/private/tmp/chat-virtual-$variant.XXXXXXXX")
printf '%s\n' "$dir" > "$out/build-roots/$variant"
git -C "$work" archive "$(cat "$out/$variant-sha.txt")" | tar -xf - -C "$dir"
cp -cR "$work/node_modules" "$dir/node_modules"
mkdir "$dir/frontend/src/app/history-probe"
cp "$out/probe-page.tsx" "$dir/frontend/src/app/history-probe/page.tsx"
cd "$dir"
NEXT_PUBLIC_API_URL=http://127.0.0.1:43519 npm run build -w frontend
