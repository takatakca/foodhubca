#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")/../.."
container=$(docker run -d --rm --network none --tmpfs /var/lib/postgresql/data:rw,size=96m \
  -e POSTGRES_HOST_AUTH_METHOD=trust postgres:16)
trap 'docker rm -f "$container" >/dev/null 2>&1 || true' EXIT

for ((attempt = 1; attempt <= 30; attempt++)); do
  if docker exec "$container" pg_isready -q -h 127.0.0.1 -U postgres; then break; fi
  if ((attempt == 30)); then docker logs "$container"; exit 1; fi
  sleep 1
done

run_sql() {
  docker exec -i "$container" psql -XAtq -v ON_ERROR_STOP=1 -U postgres "$@"
}

run_readonly_sql() {
  docker exec -i -e PGOPTIONS='-c default_transaction_read_only=on' "$container" \
    psql -XAtq -v ON_ERROR_STOP=1 -U postgres "$@"
}

assert_counts() {
  local scenario=$1 expected=$2 actual
  actual=$(run_readonly_sql < scripts/preflight-device-heartbeat-rollback.sql)
  if [[ "$actual" != "$expected" ]]; then
    printf '%s: expected %s, got %s\n' "$scenario" "$expected" "$actual" >&2
    return 1
  fi
  printf '%s: %s\n' "$scenario" "$actual"
}

run_sql < supabase/foodhub.sql
assert_counts 'Empty' '0|0|0|0|0|0|0'

run_sql <<'SQL'
insert into public.fh_docs (collection, id, data) values
  ('devices', 'legacy', '{"lastSeenAt":"2026-11-30T00:00:00.001Z","enrolledAt":"2026-11-30T00:00:00.000Z"}'),
  ('devices', 'legacy-unrevoked', '{"lastSeenAt":"2026-11-30T00:00:00.000Z","revoked":false,"assignment":null}'),
  ('devices', 'missing', '{}'),
  ('devices', 'null-after-move', '{"lastSeenAt":null,"revoked":null,"assignment":{"id":"new"},"soundOn":null,"visible":null}'),
  ('devices', 'valid-null-telemetry', '{"lastSeenAt":"2026-11-30T00:05:00.000Z","soundOn":null,"visible":null}'),
  ('devices', 'partial-telemetry', '{"lastSeenAt":"2026-11-30T00:05:00.000Z","visible":true}'),
  ('devices', 'assigned', '{"lastSeenAt":"2026-11-30T00:06:00.000Z","assignment":{"id":"valid"}}'),
  ('devices', 'revoked-with-timestamp', '{"lastSeenAt":"2026-11-30T00:00:00.000Z","revoked":true}'),
  ('devices', 'revoked-without-timestamp', '{"revoked":true}'),
  ('devices', 'non-object', 'null'),
  ('devices', 'numeric-timestamp', '{"lastSeenAt":42}'),
  ('other', 'not-a-device', '{}'),
  ('incidents', 'device-open', '{"kind":"device_offline","status":"open"}'),
  ('incidents', 'device-snoozed', '{"kind":"device_offline","status":"snoozed"}'),
  ('incidents', 'device-acknowledged', '{"kind":"device_offline","status":"acknowledged"}'),
  ('incidents', 'device-resolved', '{"kind":"device_offline","status":"resolved"}'),
  ('incidents', 'screen-open', '{"kind":"screen_down","status":"open"}');

insert into public.fh_kv (key, value) values
  ('downtime_guard_v1', '{"A":{"enabled":true},"B":{"enabled":false},"C":{"enabled":"true"},"D":null,"E":{"enabled":true}}'),
  ('downtime_guard_state_v1', '{"A":{"storeIds":["00000000-0000-0000-0000-000000000001","00000000-0000-0000-0000-000000000002","00000000-0000-0000-0000-000000000003","00000000-0000-0000-0000-000000000004"]},"C":{"storeIds":[]},"D":null}'),
  ('unrelated', '{"A":{"enabled":true}}');

insert into public.fh_channel_stores (id, channel, channel_store_id, brand_name, location_code, online, paused_until, meta) values
  ('00000000-0000-0000-0000-000000000001', 'skip', 'fixture-1', 'Test Brand', 'A', false, '2000-01-01T00:00:00Z',
    '{"platformStatus":{"state":"paused","detail":"Tablette de cuisine éteinte"}}'),
  ('00000000-0000-0000-0000-000000000002', 'skip', 'fixture-2', 'Test Brand', 'A', false, null,
    '{"platformStatus":{"state":"online","detail":"Tablette de cuisine éteinte"}}'),
  ('00000000-0000-0000-0000-000000000003', 'skip', 'fixture-3', 'Test Brand', 'B', false, null,
    '{"platformStatus":{"state":"paused","detail":"Tablette de cuisine éteinte"}}'),
  ('00000000-0000-0000-0000-000000000004', 'skip', 'fixture-4', 'Test Brand', 'A', false, null,
    '{"platformStatus":{"state":"paused","detail":"Pause manuelle"}}'),
  ('00000000-0000-0000-0000-000000000005', 'skip', 'fixture-5', 'Test Brand', 'D', false, null,
    '{"platformStatus":{"detail":"Tablette de cuisine éteinte"}}');
SQL
assert_counts 'Seeded' '2|2|2|2|3|1|1'

run_sql <<'SQL'
create role preflight_rls_reader;
grant select on public.fh_docs, public.fh_kv, public.fh_channel_stores to preflight_rls_reader;
SQL
rls_output=$({ printf 'set role preflight_rls_reader;\n'; cat scripts/preflight-device-heartbeat-rollback.sql; } | run_sql)
if [[ -n "$rls_output" ]]; then
  printf 'An RLS-filtered role returned an incomplete inventory: %s\n' "$rls_output" >&2
  exit 1
fi
printf 'RLS-filtered role: no inventory row\n'

run_sql <<'SQL'
update public.fh_kv set value = 'null' where key = 'downtime_guard_v1';
update public.fh_kv set value = '[]' where key = 'downtime_guard_state_v1';
SQL
assert_counts 'Malformed guard snapshots' '2|2|0|0|3|0|1'

# Uses the same disposable database and RLS-filtered role.
source scripts/e2e/preflight-tablet-first-call.sh
