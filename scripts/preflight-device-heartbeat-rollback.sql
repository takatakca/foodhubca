-- #303 rollback preflight for the owner. One read-only inventory of stored shapes and state.
-- Counts do not evaluate opening hours, provider status, locks, or notification eligibility.
-- Use an authorized database role with full visibility. Expect one row; no row or a permission error is inconclusive.
with devices as (
  select data
  from public.fh_docs
  where collection = 'devices'
    and jsonb_typeof(data) = 'object'
    and coalesce(data -> 'revoked', 'null'::jsonb) in ('false'::jsonb, 'null'::jsonb)
), guard_locations as (
  select settings.key as kind, location.key as code, location.value as data
  from public.fh_kv as settings
  cross join lateral jsonb_each(
    case when jsonb_typeof(settings.value) = 'object' then settings.value else '{}'::jsonb end
  ) as location
  where settings.key in ('downtime_guard_v1', 'downtime_guard_state_v1')
    and jsonb_typeof(location.value) = 'object'
), guard_pause_markers as (
  select id, location_code
  from public.fh_channel_stores
  where meta #>> '{platformStatus,detail}' = 'Tablette de cuisine éteinte'
    and coalesce(meta #>> '{platformStatus,state}', case when online then 'online' else 'paused' end) <> 'online'
)
select
  (select count(*) from devices
    where jsonb_typeof(data -> 'lastSeenAt') = 'string' and data ->> 'lastSeenAt' <> ''
      and not (data ?| array['soundOn', 'visible'])
      and coalesce(data -> 'assignment', 'null'::jsonb) = 'null'::jsonb
  ) as legacy_devices_with_last_seen_and_no_telemetry_fields,
  (select count(*) from devices where data ->> 'lastSeenAt' is null) as devices_with_null_or_missing_last_seen,
  (select count(*) from guard_locations
    where kind = 'downtime_guard_v1' and data -> 'enabled' = 'true'::jsonb
  ) as locations_with_guard_enabled,
  (select count(*) from guard_locations where kind = 'downtime_guard_state_v1') as locations_with_retained_guard_episode,
  (select count(*) from guard_pause_markers) as non_online_stores_with_guard_pause_reason,
  (select count(*) from guard_pause_markers as store
    where exists (
      select from guard_locations as episode
      where episode.kind = 'downtime_guard_state_v1' and episode.code = store.location_code
        and jsonb_typeof(episode.data -> 'storeIds') = 'array'
        and (episode.data -> 'storeIds') ? (store.id::text)
    )
  ) as guard_pause_markers_listed_in_same_kitchen_episode,
  (select count(*) from public.fh_docs
    where collection = 'incidents' and data ->> 'kind' = 'device_offline' and data ->> 'status' = 'open'
  ) as open_device_offline_incidents
where not row_security_active('public.fh_docs'::regclass)
  and not row_security_active('public.fh_kv'::regclass)
  and not row_security_active('public.fh_channel_stores'::regclass);
