-- Compare one tablet on the source and the isolated restore. PostgreSQL 16+, psql.
-- In a private psql session, use \prompt 'Tablet ID: ' device_id and, optionally,
-- \prompt 'Expected incident ID: ' expected_incident_id before \i scripts/preflight-tablet-first-call.sql.
-- An absent input, row-level security or a permission error cannot establish a checkpoint.
\if :{?device_id}
\else
  \set device_id ''
\endif
\if :{?expected_incident_id}
\else
  \set expected_incident_id ''
\endif

with input as (
  select nullif(:'device_id', '') as device_id, nullif(:'expected_incident_id', '') as expected_id
), tablet as (
  select d.id, d.data, d.data ->> 'locationCode' as kitchen,
    case
      when d.id is null then 'missing'
      when d.data -> 'id' is distinct from to_jsonb(d.id)
        or jsonb_typeof(d.data -> 'locationCode') is distinct from 'string'
        or nullif(d.key, '') is null or d.data ->> 'locationCode' is distinct from d.key then 'inconsistent'
      when d.data -> 'revoked' = 'true'::jsonb then 'revoked'
      when d.data ? 'revoked' and d.data -> 'revoked' not in ('false'::jsonb, 'null'::jsonb) then 'inconsistent'
      else 'present'
    end as state
  from input p left join public.fh_docs d on d.collection = 'devices' and d.id = p.device_id
), candidates as (
  select i.id, i.key, i.at, i.data, case
    when i.data ->> 'openedAt' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}\.[0-9]{3}Z$'
      and pg_input_is_valid(i.data ->> 'openedAt', 'timestamp with time zone')
    then (i.data ->> 'openedAt')::timestamptz end as opened_at
  from input p join public.fh_docs i on i.collection = 'incidents' and i.key = 'device_offline:' || p.device_id
), recent as (
  -- An unreadable opening time has unknown rank. With conflicting times, consider the later of the two.
  select c.*, case when c.at is not null and c.opened_at is not null then greatest(c.at, c.opened_at) end as latest_possible
  from candidates c
  order by latest_possible desc nulls first, c.id
  limit 2
), latest as (
  select r.*, lead(r.latest_possible) over (order by r.latest_possible desc nulls first, r.id) as next_at
  from recent r
  order by r.latest_possible desc nulls first, r.id
  limit 1
), inspection as (
  select p.device_id, p.expected_id, i.id, i.at, i.data, i.data ->> 'locationCode' as kitchen,
    case
      when i.id is null then 'missing'
      when i.latest_possible is null or i.opened_at <> i.at then 'inconsistent'
      when i.latest_possible = i.next_at then 'ambiguous'
      when i.data -> 'id' is distinct from to_jsonb(i.id) or i.data -> 'key' is distinct from to_jsonb(i.key)
        or i.data -> 'kind' is distinct from '"device_offline"'::jsonb
        or i.data -> 'deviceId' is distinct from to_jsonb(p.device_id)
        or jsonb_typeof(i.data -> 'locationCode') is distinct from 'string' or i.data ->> 'locationCode' = ''
        or i.data ->> 'openedAt' is distinct from to_char(i.at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
        or not exists (
          select from jsonb_array_elements(case when jsonb_typeof(i.data -> 'steps') = 'array' then i.data -> 'steps' else '[]'::jsonb end) s(step)
          where s.step ->> 'kind' = 'opened' and s.step -> 'at' = i.data -> 'openedAt'
        ) then 'inconsistent'
      when i.data ->> 'status' in ('open', 'acknowledged', 'snoozed') and i.data ->> 'resolvedAt' is null
        and i.data ->> 'resolvedBy' is null then i.data ->> 'status'
      when i.data ->> 'status' = 'resolved' then 'resolved'
      else 'inconsistent'
    end as state
  from input p left join latest i on true
), incident as (
  select * from inspection where state in ('open', 'acknowledged', 'snoozed', 'resolved')
), steps as (
  select s.step, s.seq from incident i cross join lateral jsonb_array_elements(
    case when jsonb_typeof(i.data -> 'steps') = 'array' then i.data -> 'steps' else '[]'::jsonb end
  ) with ordinality s(step, seq)
), lifecycle as (
  select jsonb_agg(jsonb_build_array(step -> 'kind', step -> 'at', step -> 'by', step -> 'deviceOfflineResolution')
    order by seq) as history
  from steps where step ->> 'kind' in ('opened', 'resolved', 'reopened', 'ack', 'snooze')
), closing as (
  select s.step, count(*) over () as matches
  from incident i cross join steps s
  where i.state = 'resolved' and s.step ->> 'kind' = 'resolved' and s.step ->> 'at' = i.data ->> 'resolvedAt'
  limit 1
), reservation as (
  select k.key, k.value ->> 'at' as claimed_at,
    case
      when k.key is null then 'missing'
      when k.value ->> 'at' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}\.[0-9]{3}Z$'
        and pg_input_is_valid(k.value ->> 'at', 'timestamp with time zone')
        and k.value ->> 'at' >= i.data ->> 'openedAt' then 'present'
      else 'inconsistent'
    end as state
  from incident i left join public.fh_kv k on k.key = 'watch:first-screen-call:' || i.id
), first_calls as (
  select m.id, m.data, m.data ->> 'purpose' as purpose,
    case
      when m.data -> 'id' is distinct from to_jsonb(m.id) or m.data -> 'incidentId' is distinct from to_jsonb(i.id)
        or m.at is null or date_trunc('milliseconds', m.at) <> m.at or m.at < i.at
        or m.data ->> 'at' is distinct from to_char(m.at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
        or (r.state = 'present' and m.data ->> 'at' < r.claimed_at)
        or jsonb_typeof(m.data -> 'ok') is distinct from 'boolean'
        or (m.data ? 'skipped' and jsonb_typeof(m.data -> 'skipped') <> 'boolean')
        or (m.data ? 'uncertain' and jsonb_typeof(m.data -> 'uncertain') <> 'boolean')
        then 'inconsistent'
      when m.data -> 'ok' = 'true'::jsonb and coalesce(m.data -> 'skipped', 'false') = 'false'::jsonb
        and coalesce(m.data -> 'uncertain', 'false') = 'false'::jsonb and m.data ->> 'ref' ~* '^CA[0-9a-f]{32}$'
        then 'accepted'
      when m.data -> 'ok' = 'true'::jsonb or m.data ->> 'ref' is not null
        or (m.data -> 'skipped' = 'true'::jsonb and m.data -> 'uncertain' = 'true'::jsonb) then 'inconsistent'
      when m.data -> 'uncertain' = 'true'::jsonb then 'uncertain'
      when m.data -> 'skipped' = 'true'::jsonb then 'skipped'
      else 'failed'
    end as state
  from incident i cross join reservation r
  join public.fh_docs m on m.collection = 'messages' and m.key = i.id
    and m.data ->> 'channel' = 'call' and m.data ->> 'purpose' in ('alert_shared_screen', 'alert_kitchen')
), receipts as (
  select count(*) as total, count(*) filter (where state = 'accepted') as accepted,
    bool_or(state = 'inconsistent') as inconsistent, min(state) as single_state,
    count(distinct purpose) filter (where state = 'accepted') as routes, min(purpose) filter (where state = 'accepted') as route,
    md5(string_agg(md5(jsonb_build_array(id, data -> 'at', purpose, state, data -> 'incidentId', data -> 'to', data -> 'ref')::text),
      ',' order by id collate "C")) as fingerprint
  from first_calls
)
select t.state as device_state, x.state as incident_state,
  case when i.id is null or t.state not in ('present', 'revoked') then 'unknown'
    when t.kitchen = i.kitchen then 'same' else 'different' end as kitchen_match,
  case when x.expected_id is null then 'not_supplied' when i.id is null then 'unknown'
    when x.expected_id = i.id then 'match' else 'mismatch' end as checkpoint,
  case
    when i.id is null then 'unknown'
    when i.state <> 'resolved' then 'active'
    when c.matches is distinct from 1 or jsonb_typeof(i.data -> 'resolvedBy') is distinct from 'string'
      or nullif(i.data ->> 'resolvedBy', '') is null or c.step -> 'by' is distinct from i.data -> 'resolvedBy'
      or i.data ->> 'resolvedAt' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}\.[0-9]{3}Z$'
      or not pg_input_is_valid(i.data ->> 'resolvedAt', 'timestamp with time zone')
      or i.data ->> 'resolvedAt' < i.data ->> 'openedAt' then 'unproven'
    when c.step ->> 'by' not in ('auto', 'Watchtower') then 'manual'
    when (c.step ->> 'by' = 'auto' or c.step ->> 'deviceOfflineResolution' = 'reassigned')
      and c.step ->> 'deviceOfflineResolution' in ('heartbeat-restored', 'reassigned', 'revoked', 'inactive-kitchen', 'disabled-rule')
      then replace(c.step ->> 'deviceOfflineResolution', '-', '_')
    when c.step ->> 'by' = 'Watchtower' and c.step ->> 'message' = 'Appareil réaffecté à une autre cuisine. / Device reassigned to another kitchen.' then 'reassigned'
    when c.step ->> 'by' = 'auto' and not (c.step ? 'deviceOfflineResolution') and c.step ->> 'message' = 'Réglé / Fixed' then 'generic_auto'
    else 'unproven'
  end as closure_evidence,
  coalesce(r.state, 'unknown') as claim_state,
  case when i.id is null then 'unknown' when m.inconsistent then 'inconsistent'
    when m.total = 0 then 'missing' when m.total > 1 then 'multiple' else m.single_state end as receipt_state,
  case when i.id is not null then m.accepted end as accepted_count,
  case when i.id is null then 'unknown' when m.routes = 0 then 'none' when m.routes > 1 then 'mixed'
    when m.route = 'alert_shared_screen' then 'shared_line' else 'kitchen_fallback' end as first_call_route,
  case when i.id is not null then md5(jsonb_build_array(
    i.id, i.device_id, i.kitchen, i.data -> 'openedAt', i.data -> 'lastSeenAt', i.state, i.data -> 'resolvedAt',
    i.data -> 'resolvedBy', i.data -> 'level', i.data -> 'screenFirstCallPending',
    i.data -> 'snoozedUntil', h.history
  )::text) end as incident_fingerprint,
  case when r.key is not null then md5(jsonb_build_array(r.key, r.claimed_at)::text) end as claim_fingerprint,
  m.fingerprint as receipt_fingerprint,
  -- Preserve the difference between a missing telemetry property and an explicit JSON null.
  -- These fields identify the saved observation. A matching digest cannot verify a physical heartbeat.
  case when t.state in ('present', 'revoked') then md5(jsonb_build_array(
    t.id, t.kitchen, t.data -> 'enrolledAt', t.data -> 'revoked', t.data -> 'lastSeenAt',
    t.data ? 'soundOn', t.data -> 'soundOn', t.data ? 'visible', t.data -> 'visible',
    jsonb_typeof(t.data -> 'assignment'), t.data #> '{assignment,id}', t.data #> '{assignment,at}',
    t.data #> '{assignment,previousHeartbeatAt}', t.data #> '{assignment,silentSince}',
    t.data #> '{assignment,signal,at}', t.data #> '{assignment,signal,locationCode}'
  )::text) end as device_fingerprint
from inspection x cross join tablet t cross join receipts m cross join lifecycle h
left join incident i on true left join closing c on true left join reservation r on true
where x.device_id is not null
  and not row_security_active('public.fh_docs'::regclass)
  and not row_security_active('public.fh_kv'::regclass);
