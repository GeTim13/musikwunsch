#!/bin/bash
# Legt eine frische Testdatenbank an und startet die Regeltests. Braucht PostgreSQL 16.
set -e; cd "$(dirname "$0")"; B=/usr/lib/postgresql/16/bin; D=$(mktemp -d); chown postgres "$D"
P="su postgres -s /bin/bash -c"; $P "$B/initdb -D $D/db -A trust >/dev/null && $B/pg_ctl -D $D/db -o '-p 5544 -k $D' -l $D/log -w start >/dev/null"
Q="$B/psql -h 127.0.0.1 -p 5544 -U postgres -v ON_ERROR_STOP=1 -q"
$Q -c "create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls; grant usage on schema public to service_role; alter default privileges in schema public grant all on tables to anon, authenticated; alter default privileges in schema public grant all on functions to anon, authenticated;"
for f in ../supabase/migrations/*.sql; do $Q -f $f; done
$Q -c "create table test_clock(t timestamptz); insert into test_clock values (null); create or replace function mw_now() returns timestamptz language sql stable security definer set search_path='' as 'select coalesce(t, now()) from public.test_clock'"
export DB=postgres://postgres@127.0.0.1:5544/postgres
node --test --test-reporter=spec --test-concurrency=1 regeln.test.mjs serato.test.mjs
$Q -c "update test_clock set t = null"
