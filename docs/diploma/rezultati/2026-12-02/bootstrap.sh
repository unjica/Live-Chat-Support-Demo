#!/usr/bin/env bash
# Run from the published checkout. Write all new evidence to a fresh run directory.
set -euo pipefail
export LC_ALL=C
source_evidence=$(cd "$(dirname "$0")" && pwd)
repo=$(git -C "$source_evidence" rev-parse --show-toplevel)
export PG18_BIN="${PG18_BIN:?Set PG18_BIN to the PostgreSQL 18.6 bin directory}"
test "$(node -v)" = v22.21.1
test "$("$PG18_BIN/postgres" --version | awk '{print $3}')" = 18.6
stage=${1:-native}
case "$stage" in init|native|compose|compose18|replay|controlled|all) ;; *) exit 2 ;; esac
a=$(mktemp -d "${TMPDIR:-/tmp}/diploma-audit.XXXXXXXX")
a=$(cd "$a" && pwd -P)
echo "Run directory: $a"
touch "$a/.diploma-audit"
final=f953eb334493c1f70465966ec5c0e9e250b7f227
git -C "$repo" worktree add --detach "$a/final" "$final"
e="$a/final/docs/diploma/rezultati/2026-12-02"
mkdir "$e"
cp "$source_evidence/"*.sh "$source_evidence/"*.py "$source_evidence/"*.cjs "$source_evidence/"*.patch "$source_evidence/compose18.override.yaml" "$e/"
"$PG18_BIN/initdb" -D "$a/pgdata" -U "$(id -un)" -A trust --locale=C.UTF-8 --encoding=UTF8 > "$e/initdb.log"
mkdir "$a/socket"
"$PG18_BIN/pg_ctl" -D "$a/pgdata" -l "$e/postgres.log" -o "-h 127.0.0.1 -p 55486 -k '$a/socket'" -w start
trap '"$PG18_BIN/pg_ctl" -D "$a/pgdata" -w stop' EXIT
for db in final_jest final_browser; do
  "$PG18_BIN/createdb" -h "$a/socket" -p 55486 "$db"
done
"$PG18_BIN/psql" -X -h "$a/socket" -p 55486 -d final_jest -c 'SELECT version()' -c 'SHOW data_directory' > "$e/environment.txt"
cd "$a/final"
run_native() { bash "$e/native.sh"; bash "$e/recovery-6002.sh"; }
run_compose() {
  test "$(docker context inspect --format '{{.Endpoints.docker.Host}}')" != ""
  case "$(docker context inspect --format '{{.Endpoints.docker.Host}}')" in unix://*) ;; *) exit 2 ;; esac
  export AUDIT_COMPOSE_PROJECT="diploma-$(openssl rand -hex 5)"
  npm ci
  bash "$e/$1.sh"
}
run_replay() {
  git -C "$repo" worktree add --detach "$a/1114039" 111403902bd7d1c344358fc5fcd4968c0ad6e3ab
  git -C "$repo" worktree add --detach "$a/f7e5c08" f7e5c08f53b9f318c717c2e1dad12256f7e645cf
  python3 "$e/make-strengthened.py"
  bash "$e/replay.sh"
}
run_controlled() (
  git -C "$repo" worktree add --detach "$a/controlled" "$final"
  cd "$a/controlled"
  git apply "$e/controlled.patch"
  npm ci
  npm run build -w backend
  cp "$e/controlled.cjs" "$e/controlled-traversal.cjs" .
  for phase in gate measure profile; do bash "$e/controlled.sh" "$phase"; done
  bash "$e/controlled-traversal.sh" traversal
)
case "$stage" in
  init) source "$e/isolated-db.sh"; "$PG18_BIN/psql" -X -h "$a/socket" -p 55486 -d final_jest -Atc "SHOW server_encoding" ;;
  native) run_native ;;
  compose|compose18) run_compose "$stage" ;;
  replay) run_replay ;;
  controlled) run_controlled ;;
  all) run_native; run_compose compose; run_compose compose18; run_replay; run_controlled ;;
esac
python3 "$e/summarize.py"
