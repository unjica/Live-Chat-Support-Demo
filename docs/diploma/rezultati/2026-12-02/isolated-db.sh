# Source from a harness stage. Verify the target before migrations or inserts.
a=$(cd "$e/../../../../.." && pwd)
pg="${PG18_BIN:?Set PG18_BIN to PostgreSQL 18.6 bin directory}"
test "$(node -v)" = v22.21.1
test -f "$a/.diploma-audit"
test "$("$pg/psql" -X -w -h "$a/socket" -p 55486 -d postgres -Atc 'SHOW data_directory')" = "$a/pgdata"
test "$("$pg/psql" -X -w -h "$a/socket" -p 55486 -d postgres -Atc 'SHOW server_version' | awk '{print $1}')" = 18.6
test "$("$pg/psql" -X -w -h 127.0.0.1 -p 55486 -d postgres -Atc 'SHOW data_directory')" = "$a/pgdata"
