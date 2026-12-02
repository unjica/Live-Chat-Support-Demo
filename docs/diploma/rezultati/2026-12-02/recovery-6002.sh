#!/bin/bash
set -eu
e=$(cd "$(dirname "$0")" && pwd)
source "$e/isolated-db.sh"
cd "$e/../../../.."
export NEXT_PUBLIC_API_URL=http://127.0.0.1:43101
export OPERATOR_SECRET="$(openssl rand -hex 32)"
export DATABASE_URL="postgresql://$(id -un)@127.0.0.1:55486/final_browser"
python3 - <<'PY'
from pathlib import Path
src = Path("e2e/chat.spec.ts").read_text()
start = src.index('test("large reconnect gap')
case = src[start:].replace('large reconnect gap pauses at the socket limit and resumes its remaining pages','recovers 6002 missed messages with exact ordered content')
case = case.replace('length: 6001', 'length: 6002')
start_assert = case.index('    await expect(page.getByTestId("message-content")).toHaveCount')
end_assert = case.index('\n  } finally', start_assert)
case = case[:start_assert] + '''    await expect(page.getByTestId("message-content")).toHaveText([
      "Before large gap",
      ...Array.from({ length: 6002 }, (_, i) => `Gap message ${i + 1}`),
    ], { timeout: 70000 });''' + case[end_assert:]
original = src[:src.index('test("H3:')]
Path("e2e/audit-recovery-6002.spec.ts").write_text(original + case)
PY
cp e2e/audit-recovery-6002.spec.ts "$e/"
npm run test:e2e -- e2e/audit-recovery-6002.spec.ts > "$e/recovery-6002.log" 2>&1
