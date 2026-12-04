#!/bin/bash
set -euo pipefail
out=$(cd "$(dirname "$0")" && pwd)
cd /path/to/research-user/Documents/Live-Chat-Support-Demo-send-authorization
export PATH="$HOME/.nvm/versions/node/v22.21.1/bin:$PATH"
pg=/opt/homebrew/opt/postgresql@18/bin
run=$(mktemp -d /private/tmp/chat-auth-regression.XXXXXXXX)
"$pg/initdb" -D "$run/data" -U bench -A trust --locale=C.UTF-8 --encoding=UTF8 > "$out/regression-init.log"
"$pg/pg_ctl" -D "$run/data" -l "$out/regression-postgres.log" -o "-h 127.0.0.1 -p 55528 -k '$run'" -w start
trap '"$pg/pg_ctl" -D "$run/data" -w stop' EXIT
export DATABASE_URL=postgresql://bench@127.0.0.1:55528/postgres OPERATOR_SECRET=$(openssl rand -hex 32) NEXT_PUBLIC_API_URL=http://127.0.0.1:43101
test "$("$pg/psql" -X "$DATABASE_URL" -Atc 'SHOW data_directory')" = "$run/data"
"$pg/psql" -X "$DATABASE_URL" -Atc 'SELECT version()' > "$out/regression-version.txt"
"$pg/psql" -X "$DATABASE_URL" -v ON_ERROR_STOP=1 -f backend/prisma/migrations/202610230001_init/migration.sql -f backend/prisma/migrations/202610270001_operator_last_read/migration.sql > "$out/regression-migrations.log"
npm test > "$out/jest.log" 2>&1
npm run lint > "$out/lint.log" 2>&1
npm run typecheck > "$out/typecheck.log" 2>&1
npm run build > "$out/build.log" 2>&1
npm run test:e2e -- --grep "both interfaces page older" > "$out/anchor-focused.log" 2>&1
npm run test:e2e > "$out/playwright.log" 2>&1
