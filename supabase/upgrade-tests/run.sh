#!/usr/bin/env bash
# Upgrade test on plain Postgres (task 20): applies the migrations up to the
# households migration, loads data shaped like the live project's, applies the
# rest, and checks every existing user kept the same rows.
#
# `supabase test db` (which runs everything in supabase/tests) can only test a
# database that already has every migration, so this lives apart and runs
# against any empty Postgres 16:
#   PGHOST=localhost PGUSER=postgres PGPASSWORD=postgres supabase/upgrade-tests/run.sh
# Supabase's own schemas (auth, storage, pg_cron, pg_net) are stubbed in
# supabase-stubs.sql with just what our migrations touch.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
migrations="$here/../migrations"
split=20261210100000
db="${UPGRADE_DB:-upgrade_test}"

psql_admin() { psql -X -q -v ON_ERROR_STOP=1 -d postgres "$@"; }
run() { psql -X -q -v ON_ERROR_STOP=1 -d "$db" "$@"; }

psql_admin -c "drop database if exists $db" -c "create database $db"
run -f "$here/supabase-stubs.sql"

apply() {
  # pg_cron and pg_net are stubbed, so their `create extension` lines are skipped.
  sed -e '/create extension if not exists pg_cron/d' -e '/create extension if not exists pg_net/d' "$1" \
    | run -f - >/dev/null
  echo "applied $(basename "$1")"
}

for f in "$migrations"/*.sql; do
  [[ "$(basename "$f")" < "$split" ]] && apply "$f"
done
run -f "$here/households.before.sql"
for f in "$migrations"/*.sql; do
  [[ "$(basename "$f")" < "$split" ]] || apply "$f"
done
run -f "$here/households.after.sql"
echo "upgrade checks passed"
