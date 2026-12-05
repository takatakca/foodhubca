# Sourced by preflight-device-heartbeat-rollback.sh inside its isolated PostgreSQL container.
proof_sql=scripts/preflight-tablet-first-call.sql
tablet=00000000-0000-4000-8000-000000000011
other_tablet=00000000-0000-4000-8000-000000000012
latest=00000000-0000-4000-8000-000000000021
earlier=00000000-0000-4000-8000-000000000022
other_incident=00000000-0000-4000-8000-000000000023

seed_sql() {
  run_sql -v tablet="$tablet" -v other_tablet="$other_tablet" -v latest="$latest" \
    -v earlier="$earlier" -v other_incident="$other_incident"
}

# Each successful observation must consist solely of the expected classifications and optional opaque digests.
assert_proof() {
  local scenario=$1 expected=$2 result digest
  local -a fields
  shift 2
  result=$(run_readonly_sql "$@" < "$proof_sql")
  IFS='|' read -ra fields <<< "$result|END"
  if [[ "$result" == *$'\n'* || ${#fields[@]} != 14 || "${fields[13]}" != END ]]; then
    echo "$scenario: unexpected evidence row shape" >&2
    return 1
  fi
  if [[ "$(IFS='|'; echo "${fields[*]:0:9}")" != "$expected" ]]; then
    echo "$scenario: unexpected evidence classification" >&2
    return 1
  fi
  for digest in "${fields[@]:9:4}"; do
    if [[ -n "$digest" && ! "$digest" =~ ^[0-9a-f]{32}$ ]]; then
      echo "$scenario: unexpected evidence fingerprint" >&2
      return 1
    fi
  done
  captured="$result"
  printf '%s: expected evidence\n' "$scenario"
}

# Include the full result in comparisons, but never print a device id, a receipt, or even its fingerprint.
database_snapshot() {
  run_readonly_sql <<'SQL'
select md5(coalesce((select jsonb_agg(to_jsonb(d) order by collection,id)::text from public.fh_docs d),'')
        || coalesce((select jsonb_agg(to_jsonb(k) order by key)::text from public.fh_kv k),''));
SQL
}

seed_sql <<'SQL'
insert into public.fh_docs (collection, id, key, at, data)
select 'devices', id, kitchen, '2026-11-20 12:00:00Z',
       jsonb_build_object('id',id,'name','Private fixture tablet','locationCode',kitchen,
         'enrolledAt','2026-11-20T12:00:00.000Z','lastSeenAt','2026-11-20T12:00:00.000Z')
from (values (:'tablet','TEST_NORTH'),(:'other_tablet','TEST_SOUTH')) d(id,kitchen);

insert into public.fh_docs (collection, id, key, at, data)
select 'incidents', id, 'device_offline:' || device_id, opened::timestamptz,
       jsonb_build_object('id',id,'key','device_offline:' || device_id,'kind','device_offline',
         'deviceId',device_id,'locationCode',kitchen,'status',status,'openedAt',opened,'lastSeenAt',opened,
         'steps',jsonb_build_array(jsonb_build_object('kind','opened','at',opened)))
from (values
  (:'latest',:'tablet','TEST_NORTH','open','2026-11-26T12:00:00.000Z'),
  (:'earlier',:'tablet','TEST_NORTH','resolved','2026-11-22T12:00:00.000Z'),
  (:'other_incident',:'other_tablet','TEST_SOUTH','open','2026-11-26T12:00:00.000Z')
) i(id,device_id,kitchen,status,opened);

insert into public.fh_kv (key, value)
select 'watch:first-screen-call:' || id, jsonb_build_object('at','2026-11-26T12:01:00.000Z')
from (values (:'earlier'),(:'other_incident')) prior(id);

-- The first two calls are to the same masked phone but belong to other occurrences.
-- A manager text and a later voice escalation on the chosen occurrence are not its first kitchen call.
insert into public.fh_docs (collection,id,key,at,data)
select 'messages', id, incident, '2026-11-26T12:02:00Z',
       jsonb_build_object('id',id,'at','2026-11-26T12:02:00.000Z','incidentId',incident,
         'channel',channel,'purpose',purpose,'ok',true,'to','+1••••••0103','ref','CA'||repeat('a',32))
from (values
  ('first-other-date',:'earlier','call','alert_shared_screen'),
  ('first-other-tablet',:'other_incident','call','alert_kitchen'),
  ('manager-sms',:'latest','sms','alert'),
  ('later-escalation',:'latest','call','alert')
) m(id,incident,channel,purpose);
SQL

device=(-v device_id="$tablet")
matched=("${device[@]}" -v expected_incident_id="$latest")
open="present|open|same"
before=$(database_snapshot)
assert_proof 'Other calls on the shared line' "$open|not_supplied|active|missing|missing|0|none" "${device[@]}"
assert_proof 'Earlier occurrence supplied' "$open|mismatch|active|missing|missing|0|none" "${device[@]}" -v expected_incident_id="$earlier"
assert_proof 'Latest occurrence supplied' "$open|match|active|missing|missing|0|none" "${matched[@]}"
[[ "$(database_snapshot)" == "$before" ]]

seed_sql <<'SQL'
insert into public.fh_kv (key,value) values
  ('watch:first-screen-call:' || :'latest', '{"at":"2026-11-26T12:01:00.000Z"}');
insert into public.fh_docs (collection,id,key,at,data) values (
  'messages','own-call',:'latest','2026-11-26T12:02:05Z',
  jsonb_build_object('id','own-call','incidentId',:'latest','at','2026-11-26T12:02:05.000Z',
    'channel','call','purpose','alert_shared_screen','to','+1••••••0103','ok',true,'ref','CA'||repeat('c',32))
);
SQL
before=$(database_snapshot)
accepted="$open|match|active|present|accepted|1|shared_line"
assert_proof 'Only one exact acceptance' "$accepted" "${matched[@]}"
first_observation=$captured
assert_proof 'Same checkpoint queried again' "$accepted" "${matched[@]}"
[[ "$captured" == "$first_observation" && "$(database_snapshot)" == "$before" ]]

seed_sql <<'SQL'
delete from public.fh_kv where key='watch:first-screen-call:' || :'latest';
SQL
assert_proof 'Accepted receipt survives missing claim' "$open|match|active|missing|accepted|1|shared_line" "${matched[@]}"
seed_sql <<'SQL'
insert into public.fh_kv (key,value) values ('watch:first-screen-call:' || :'latest', '{"at":"2026-02-30T12:01:00.000Z"}');
SQL
assert_proof 'Malformed reservation date' "$open|match|active|inconsistent|accepted|1|shared_line" "${matched[@]}"
seed_sql <<'SQL'
update public.fh_kv set value='{"at":"2026-11-26T12:01:00.000Z"}' where key='watch:first-screen-call:' || :'latest';
SQL

# Rewriting an unrelated incident, a call to the same line, and the old tablet document's update time
# must not move the checkpoint to a different occurrence or fabricate a fresh heartbeat.
seed_sql <<'SQL'
update public.fh_docs set updated_at='2026-12-01T12:00:00Z'
where (collection='devices' and id=:'tablet') or (collection='incidents' and id=:'earlier');
update public.fh_docs set data=data || '{"name":"Synthetic renamed tablet"}' where collection='devices' and id=:'tablet';
update public.fh_docs set data=jsonb_set(data,'{ref}',to_jsonb('CA'||repeat('f',32)))
where collection='messages' and id='first-other-tablet';
SQL
assert_proof 'Unrelated rewrites' "$accepted" "${matched[@]}"
[[ "$captured" == "$first_observation" ]]
seed_sql <<'SQL'
update public.fh_docs set data=data || '{"assignment":{"id":"kitchen-round-trip"}}'
where collection='devices' and id=:'tablet';
SQL
assert_proof 'Reassigned to the same kitchen' "$accepted" "${matched[@]}"
[[ "${captured%|*}" == "${first_observation%|*}" && "${captured##*|}" != "${first_observation##*|}" ]]

seed_sql <<'SQL'
update public.fh_docs set data=data || jsonb_build_object('status','resolved','resolvedBy','auto',
 'resolvedAt','2026-11-26T12:04:00.000Z','steps',data->'steps' || jsonb_build_array(
   jsonb_build_object('at','2026-11-26T12:04:00.000Z','kind','resolved','by','auto','message','Réglé / Fixed')))
where collection='incidents' and id=:'latest';
SQL
generic="present|resolved|same|match|generic_auto|present|accepted|1|shared_line"
assert_proof 'Historical closure without a reason' "$generic" "${matched[@]}"
[[ "$captured" != "$first_observation" ]]
closed_observation=$captured
closed_device_digest=${captured##*|}
# Evidence of a check-in on the *current* device cannot prove why an older automatic closure happened.
seed_sql <<'SQL'
update public.fh_docs set data=data || '{"lastSeenAt":"2026-11-29T12:00:00.000Z","visible":true,"soundOn":true}'
where collection='devices' and id=:'tablet';
SQL
assert_proof 'Later heartbeat does not explain old closure' "$generic" "${matched[@]}"
[[ "${captured%|*}" == "${closed_observation%|*}" && "${captured##*|}" != "$closed_device_digest" ]]

seed_sql <<'SQL'
update public.fh_docs set data=jsonb_set(data,'{steps,1,deviceOfflineResolution}','"heartbeat-restored"')
where collection='incidents' and id=:'latest';
SQL
assert_proof 'Explicit heartbeat resolution' 'present|resolved|same|match|heartbeat_restored|present|accepted|1|shared_line' "${matched[@]}"

closed='present|resolved|same|match|heartbeat_restored|present'
trace=$captured
seed_sql <<'SQL'
update public.fh_docs set data = data || '{"level":2}' where collection='incidents' and id=:'latest';
SQL
assert_proof 'Escalation phase changed' "$closed|accepted|1|shared_line" "${matched[@]}"
[[ "$captured" != "$trace" ]]
trace=$captured
seed_sql <<'SQL'
update public.fh_docs set data=data || '{"lastSeenAt":"2026-11-26T12:03:00.000Z"}'
where collection='incidents' and id=:'latest';
SQL
assert_proof 'Last incident observation changed' "$closed|accepted|1|shared_line" "${matched[@]}"
[[ "$captured" != "$trace" ]]
trace=$captured
seed_sql <<'SQL'
update public.fh_docs set data=jsonb_set(data,'{to}','"+1••••••0104"') where collection='messages' and id='own-call';
SQL
assert_proof 'Stored destination mask changed' "$closed|accepted|1|shared_line" "${matched[@]}"
[[ "$captured" != "$trace" ]]

seed_sql <<'SQL'
update public.fh_docs set data=(data - 'ref') || '{"ok":false}' where collection='messages' and id='own-call';
SQL
assert_proof 'Known provider failure' "$closed|failed|0|none" "${matched[@]}"
seed_sql <<'SQL'
update public.fh_docs set data=data || '{"uncertain":true}' where collection='messages' and id='own-call';
SQL
assert_proof 'Uncertain provider acceptance' "$closed|uncertain|0|none" "${matched[@]}"

seed_sql <<'SQL'
update public.fh_docs set data=(data - 'uncertain') || '{"ok":true,"ref":"invalid"}'
where collection='messages' and id='own-call';
SQL
assert_proof 'Malformed provider reference' "$closed|inconsistent|0|none" "${matched[@]}"

seed_sql <<'SQL'
update public.fh_docs set data=(data - 'ref') || '{"ok":false,"skipped":true}'
where collection='messages' and id='own-call';
insert into public.fh_docs (collection,id,key,at,data)
select 'messages','own-fallback',key,at,data || jsonb_build_object('id','own-fallback','purpose','alert_kitchen',
  'skipped',false,'ok',true,'ref','CA'||repeat('d',32))
from public.fh_docs where collection='messages' and id='own-call';
SQL
assert_proof 'Two attempts including a fallback' "$closed|multiple|1|kitchen_fallback" "${matched[@]}"

seed_sql <<'SQL'
update public.fh_docs set data=(data - 'skipped') || jsonb_build_object('ok',true,'ref','CA'||repeat('e',32))
where collection='messages' and id='own-call';
SQL
assert_proof 'Two accepted first-call routes' "$closed|multiple|2|mixed" "${matched[@]}"
seed_sql <<'SQL'
delete from public.fh_docs where collection='messages' and id='own-call';
update public.fh_docs set at='2026-11-26T11:59:00Z',data=data || '{"at":"2026-11-26T11:59:00.000Z"}'
where collection='messages' and id='own-fallback';
SQL
assert_proof 'Receipt predates the incident' "$closed|inconsistent|0|none" "${matched[@]}"

before=$(database_snapshot)
restricted=$({ printf 'set role preflight_rls_reader;\n'; cat "$proof_sql"; } | run_readonly_sql "${matched[@]}")
if [[ -n "$restricted" ]]; then
  echo 'RLS-filtered role produced an evidence row' >&2
  exit 1
fi
run_sql -c 'create role tablet_proof_no_read'
if { printf 'set role tablet_proof_no_read;\n'; cat "$proof_sql"; } | run_readonly_sql "${matched[@]}" >/dev/null 2>&1; then
  echo 'Unprivileged role silently accepted by evidence query' >&2
  exit 1
fi
[[ "$(database_snapshot)" == "$before" ]]
printf 'Filtered and unprivileged roles: no actionable evidence\n'

seed_sql <<'SQL'
insert into public.fh_docs (collection,id,key,at,data)
select 'incidents','tied-incident',key,at,data || '{"id":"tied-incident"}'
from public.fh_docs where collection='incidents' and id=:'latest';
SQL
assert_proof 'Two latest occurrences at the same instant' 'present|ambiguous|unknown|unknown|unknown|unknown|unknown||unknown' "${matched[@]}"
assert_proof 'Unknown device' 'missing|missing|unknown|unknown|unknown|unknown|unknown||unknown' \
  -v device_id=00000000-0000-4000-8000-000000000099 -v expected_incident_id="$latest"


seed_sql <<'SQL'
delete from public.fh_docs where collection='incidents' and id='tied-incident';
-- A row can be newer in the payload despite an older physical timestamp. It cannot be ordered reliably.
update public.fh_docs set data=data || '{"openedAt":"2026-12-01T12:00:00.000Z"}'
where collection='incidents' and id=:'earlier';
SQL
assert_proof 'Contradictory opening and storage dates' 'present|inconsistent|unknown|unknown|unknown|unknown|unknown||unknown' "${matched[@]}"

seed_sql <<'SQL'
delete from public.fh_docs where collection='incidents' and key='device_offline:' || :'tablet';
SQL
assert_proof 'Device without a previous occurrence' 'present|missing|unknown|unknown|unknown|unknown|unknown||unknown' "${matched[@]}"
[[ -z "$(run_readonly_sql < "$proof_sql")" ]]
printf 'No tablet selected: no evidence row\n'
