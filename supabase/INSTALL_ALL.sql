-- TAKATAK Food Hub — ONE-PASTE DATABASE INSTALL
-- Paste this entire file into the Supabase SQL Editor and click Run. Safe to run again after an upgrade.
-- It contains 2 install files in order. Regenerate with: node scripts/build-install-sql.mjs

-- ============================================================
-- FILE: foodhub.sql
-- ============================================================
-- TAKATAK Food Hub — operations tables (orders, stores, menus, jobs).
-- File 1 of 2 (then rc10.sql). Both are included in INSTALL_ALL.sql.

create table if not exists fh_channel_stores (
  id uuid primary key default gen_random_uuid(),
  channel text not null check (channel in ('uber_eats','doordash','skip','tgtg')),
  channel_store_id text not null,
  brand_name text not null,
  location_code text not null,
  clover_merchant_id text,
  auto_accept boolean not null default true,
  online boolean not null default true,
  paused_until timestamptz,
  last_status_source text,
  meta jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (channel, channel_store_id)
);

create table if not exists fh_orders (
  id uuid primary key default gen_random_uuid(),
  channel text not null,
  marketplace text not null,
  external_order_id text not null,
  channel_store_id text,
  brand_name text,
  location_code text,
  status text not null default 'new' check (status in ('new','accepted','ready','dispatched','completed','cancelled','failed')),
  total numeric(12,2) not null default 0,
  pos_order_id text,
  pos_error text,
  channel_error text,
  placed_at timestamptz,
  data jsonb not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (channel, external_order_id)
);
create index if not exists fh_orders_created_idx on fh_orders (created_at desc);
create index if not exists fh_orders_status_idx on fh_orders (status);

create table if not exists fh_order_events (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references fh_orders(id) on delete cascade,
  type text not null,
  detail jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index if not exists fh_order_events_order_idx on fh_order_events (order_id, created_at);

create table if not exists fh_menus (
  brand_name text primary key,
  menu jsonb not null,
  updated_at timestamptz not null default now()
);

create table if not exists fh_jobs (
  id uuid primary key default gen_random_uuid(),
  kind text not null,
  channel text not null,
  reference text,
  status text not null default 'queued' check (status in ('queued','done','error')),
  request jsonb not null default '{}'::jsonb,
  result jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists fh_jobs_reference_idx on fh_jobs (reference);

create table if not exists fh_kv (
  key text primary key,
  value jsonb not null,
  updated_at timestamptz not null default now()
);

-- RC8 (Atlas parity): order timeline, courier step, activity log, users.
alter table fh_orders add column if not exists timeline jsonb not null default '{}'::jsonb;
alter table fh_orders drop constraint if exists fh_orders_status_check;
alter table fh_orders add constraint fh_orders_status_check check (status in ('new','accepted','ready','dispatched','completed','cancelled','failed'));
create index if not exists fh_orders_location_idx on fh_orders (location_code, created_at desc);
create index if not exists fh_orders_pending_clover_receipt_idx on fh_orders ((timeline->>'cloverReceiptPendingFor'))
  where timeline->>'cloverReceiptPendingFor' is not null;

create table if not exists fh_activity (
  id uuid primary key default gen_random_uuid(),
  at timestamptz not null default now(),
  actor text not null,
  source text not null,
  kind text not null,
  action text not null,
  status text not null,
  summary text not null,
  channel text,
  brand_name text,
  location_code text,
  store_id text,
  order_id text,
  detail jsonb not null default '{}'::jsonb
);
create index if not exists fh_activity_at_idx on fh_activity (at desc);
create index if not exists fh_activity_kind_idx on fh_activity (kind, at desc);

create table if not exists fh_users (
  id uuid primary key default gen_random_uuid(),
  username text not null unique,
  name text not null,
  role text not null check (role in ('owner','manager','operator','menu','analyst')),
  locations text[] not null default '{}',
  password_hash text not null,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  last_login_at timestamptz
);

-- Security: server-only tables (service-role key bypasses RLS; anon key gets nothing).
alter table fh_channel_stores enable row level security;
alter table fh_orders enable row level security;
alter table fh_order_events enable row level security;
alter table fh_menus enable row level security;
alter table fh_jobs enable row level security;
alter table fh_kv enable row level security;
alter table fh_activity enable row level security;
alter table fh_users enable row level security;

-- ---------------------------------------------------------------------------
-- RC9: generic documents (statement imports, payout lines, reconciliation cases,
-- ledger approvals, TGTG bag log, courier events…). One table, keyed by collection.
-- ---------------------------------------------------------------------------
create table if not exists fh_docs (
  collection text not null,
  id text not null,
  key text,
  at timestamptz,
  data jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now(),
  primary key (collection, id)
);
create index if not exists fh_docs_collection_at_idx on fh_docs (collection, at desc);
create index if not exists fh_docs_collection_key_idx on fh_docs (collection, key);
alter table fh_docs enable row level security;

-- A direct Skip cancellation and a signed provider fallback notice may arrive in either order.
-- Lock even an absent order. Store the order, attribution and original event together.
-- Keep this notice-only RPC under a distinct name: some deployed databases already expose
-- a broader six-argument public.fh_apply_skip_lifecycle RPC.
begin;
create or replace function public.fh_apply_skip_notice(
  p_kind text, p_external_id text, p_order jsonb, p_message text, p_detail jsonb
) returns jsonb
language plpgsql security invoker set search_path = pg_catalog
as $skip_lifecycle$
declare
  current_order public.fh_orders%rowtype;
  seed public.fh_orders%rowtype;
  pending_key text := 'pending:skip:' || p_external_id;
  pending jsonb;
  cancellation jsonb;
  entry jsonb;
  entry_status text;
  observed_at timestamptz;
  event_at text;
  inserted boolean := false;
  parked boolean := false;
  cancel_now boolean;
  previous_fulfillment text;
  mark_backup boolean;
  set_failed boolean;
  change_timeline jsonb := '{}'::jsonb;
  reason text;
begin
  if p_kind is null or p_kind not in ('cancel', 'backup') or nullif(p_external_id, '') is null
      or jsonb_typeof(p_detail) is distinct from 'object' or (p_kind = 'backup' and p_order is null) then
    raise exception 'Invalid Skip lifecycle notice' using errcode = '22023';
  end if;
  if p_order is not null then
    seed := jsonb_populate_record(null::public.fh_orders, p_order);
    if seed.channel is distinct from 'skip' or seed.external_order_id is distinct from p_external_id
        or seed.data->>'channel' is distinct from seed.channel
        or seed.data->>'externalOrderId' is distinct from p_external_id
        or seed.data->>'channelStoreId' is distinct from seed.channel_store_id then
      raise exception 'Invalid Skip lifecycle order' using errcode = '22023';
    end if;
    if coalesce(seed.data->>'viaHub', '') <> '' or coalesce(seed.data->>'viaPos', '') <> '' then
      return jsonb_build_object('order', null, 'isNew', false, 'outcome', 'ignored');
    end if;
    if nullif(seed.channel_store_id, '') is null then
      return jsonb_build_object('order', null, 'isNew', false, 'outcome', 'conflicting_store');
    end if;
  end if;

  perform pg_advisory_xact_lock(hashtextextended('foodhub:skip:' || p_external_id, 0));
  observed_at := clock_timestamp();
  event_at := to_char(observed_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
  select * into current_order from public.fh_orders where channel = 'skip' and external_order_id = p_external_id for update;
  select value into pending from public.fh_kv where key = pending_key for update;
  if coalesce(pending->>'consumedAt', '') = '' and pending->'status'->>'platformState' ~* 'cancel|fail' then
    cancellation := pending->'status';
    parked := true;
  else
    -- The cancellation can already have been acknowledged before its worker claims it.
    select d.data, d.key into entry, entry_status from public.fh_docs d
      where d.collection = 'skip_lifecycle_inbox' and d.id = 'skip-cancel:' || p_external_id;
    if found then
      if entry->>'id' is distinct from 'skip-cancel:' || p_external_id
          or entry->>'channel' is distinct from 'skip' or entry->>'kind' is distinct from 'skip_cancel'
          or entry->>'reference' is distinct from p_external_id or entry#>'{body,orderID}' is distinct from to_jsonb(p_external_id)
          or coalesce(entry_status, '') not in ('received', 'processing', 'failed', 'done') or entry->>'status' is distinct from entry_status then
        raise exception 'The saved Skip cancellation could not be matched with its provider order.' using errcode = '22023';
      end if;
      cancellation := jsonb_build_object('platformState', 'cancelled', 'at', entry->>'receivedAt', 'detail',
        jsonb_strip_nulls(jsonb_build_object('reason', entry#>'{body,reason,code}', 'happenedAt', entry#>'{body,happenedAt}', 'source', 'skip_direct')));
    elsif p_kind = 'cancel' then
      cancellation := jsonb_build_object('platformState', 'cancelled', 'at', event_at,
        'detail', p_detail || '{"source":"skip_direct"}'::jsonb);
    end if;
  end if;

  if current_order.id is null then
    if p_order is null then
      if not parked then
        -- Keep the courier information written by other intake paths. A retry keeps the first cancellation.
        insert into public.fh_kv as previous (key, value, updated_at)
          values (pending_key, jsonb_build_object('status', cancellation), observed_at)
          on conflict (key) do update set value = (previous.value - 'consumedAt') || excluded.value, updated_at = excluded.updated_at;
        parked := true;
      end if;
      -- Ordinary intake is outside this advisory lock and may have inserted while the notice was saved.
      select * into current_order from public.fh_orders where channel = 'skip' and external_order_id = p_external_id for update;
      if current_order.id is null then
        return jsonb_build_object('order', null, 'isNew', false, 'outcome', 'parked');
      end if;
    else
      insert into public.fh_orders (channel, external_order_id, marketplace, channel_store_id, brand_name, location_code,
        status, total, placed_at, data, created_at, updated_at)
      values ('skip', p_external_id, seed.marketplace, seed.channel_store_id, seed.brand_name, seed.location_code,
        case when cancellation is null then 'failed' else 'cancelled' end, seed.total, seed.placed_at, seed.data, observed_at, observed_at)
      on conflict (channel, external_order_id) do nothing returning * into current_order;
      inserted := found;
      if not inserted then
        select * into strict current_order from public.fh_orders where channel = 'skip' and external_order_id = p_external_id for update;
      end if;
    end if;
  end if;

  if coalesce(current_order.data->>'viaHub', '') <> '' or coalesce(current_order.data->>'viaPos', '') <> '' then
    return jsonb_build_object('order', null, 'isNew', false, 'outcome', 'ignored');
  end if;
  if p_order is not null and (current_order.channel_store_id is distinct from seed.channel_store_id
      or current_order.data->>'channelStoreId' is distinct from seed.channel_store_id) then
    return jsonb_build_object('order', null, 'isNew', false, 'outcome', 'conflicting_store');
  end if;

  cancel_now := cancellation is not null and (inserted or (current_order.status <> 'cancelled'
    and (p_kind = 'cancel' or current_order.status in ('new', 'failed', 'accepted', 'ready'))));
  mark_backup := p_kind = 'backup' and (current_order.timeline->'skipBackupReported') is distinct from 'true'::jsonb;
  set_failed := mark_backup and not cancel_now and current_order.status in ('new', 'failed');
  if p_kind = 'backup' and not exists (
    select from public.fh_order_events where order_id = current_order.id and type = 'routed_to_skip_tablet'
      and detail->>'status' is distinct from 'done'
      and (detail->>'source' = 'provider_notice' or starts_with(detail->>'message', 'Skip sent this order to the tablet: '))
  ) then
    -- Same UUID as #310. A collision with unrelated evidence aborts the entire transaction.
    insert into public.fh_order_events (id, order_id, type, detail, created_at)
      values (current_order.id, current_order.id, 'routed_to_skip_tablet',
        p_detail || jsonb_build_object('message', p_message, 'source', 'provider_notice'), observed_at);
  end if;
  if cancel_now then
    if not inserted and p_kind = 'cancel' and current_order.status in ('dispatched', 'completed') then
      previous_fulfillment := current_order.status;
    end if;
    reason := coalesce(cancellation#>>'{detail,reason}', cancellation#>>'{detail,event}', 'Cancelled on the platform');
    change_timeline := jsonb_build_object('cancelledAt', event_at, 'cancelReason', reason,
      'cancelledBy', case when reason ~* 'customer|eater' then 'customer' else 'platform' end);
    change_timeline := change_timeline || jsonb_strip_nulls(jsonb_build_object(
      'skipCancelledAfterFulfillment', previous_fulfillment,
      'cancelStage', case when coalesce(current_order.timeline->>'acceptedAt', '') <> '' then 'after_accept'
                          when previous_fulfillment is null then 'before_accept' end));
    insert into public.fh_order_events (order_id, type, detail, created_at)
      values (current_order.id, 'platform_status', coalesce(cancellation->'detail', '{}'::jsonb)
        || jsonb_build_object('state', cancellation->>'platformState', 'at', cancellation->>'at')
        || case when previous_fulfillment is null then '{}'::jsonb else jsonb_build_object(
          'previousStatus', previous_fulfillment,
          'message', 'Skip cancelled after handoff. Compare the Clover ticket, handoff record and Skip payout before closing or refunding the order.',
          'messageFr', 'Skip a annulé la commande après sa remise. Comparez le billet Clover, la preuve de remise et le versement Skip avant toute clôture ou tout remboursement.') end, observed_at);
  end if;
  if mark_backup then change_timeline := change_timeline || '{"skipBackupReported":true}'::jsonb; end if;
  if cancel_now or mark_backup then
    update public.fh_orders set
      status = case when cancel_now then 'cancelled' when set_failed then 'failed' else status end,
      channel_error = case when set_failed and (status <> 'failed' or nullif(channel_error, '') is null) then p_message else channel_error end,
      timeline = coalesce(timeline, '{}'::jsonb) || change_timeline,
      updated_at = greatest(clock_timestamp(), updated_at + interval '1 millisecond')
    where id = current_order.id returning * into current_order;
  end if;
  if parked and current_order.status = 'cancelled' then
    update public.fh_kv set value = value || jsonb_build_object('consumedAt', event_at), updated_at = observed_at where key = pending_key;
  end if;
  return jsonb_build_object('order', to_jsonb(current_order), 'isNew', inserted,
    'outcome', case when current_order.status = 'cancelled' then 'cancelled' else 'backed_up' end)
    || case when cancel_now or set_failed then '{"transitioned":true}'::jsonb else '{}'::jsonb end;
end;
$skip_lifecycle$;

revoke all on function public.fh_apply_skip_notice(text, text, jsonb, text, jsonb) from public;
do $skip_lifecycle_permissions$
declare role_name text;
begin
  for role_name in select rolname from pg_roles where rolname in ('anon', 'authenticated', 'service_role') loop
    execute format('%s on function public.fh_apply_skip_notice(text, text, jsonb, text, jsonb) %s %I',
      case when role_name = 'service_role' then 'grant execute' else 'revoke all' end,
      case when role_name = 'service_role' then 'to' else 'from' end, role_name);
  end loop;
end;
$skip_lifecycle_permissions$;
commit;

-- ============================================================
-- FILE: rc10.sql
-- ============================================================
-- TAKATAK Food Hub RC10 — passwordless sign-in, staff PINs, kitchen devices, Watchtower.
-- Safe to run more than once. Run after foodhub.sql (INSTALL_ALL.sql already contains both).

-- People sign in with a one-time code or link sent to their email / phone. Passwords become optional
-- (kept only for the owner's recovery login and older scripts).
alter table fh_users alter column password_hash drop not null;
alter table fh_users add column if not exists email text;
alter table fh_users add column if not exists phone text;
alter table fh_users add column if not exists pin_hash text;
alter table fh_users add column if not exists prefs jsonb not null default '{}'::jsonb;
create unique index if not exists fh_users_email_key on fh_users (lower(email)) where email is not null;
create unique index if not exists fh_users_phone_key on fh_users (phone) where phone is not null;

-- Everything else RC10 stores (sign-in challenges, kitchen devices, incidents, the message outbox,
-- policy and alert settings) lives in fh_docs / fh_kv, created and indexed by foodhub.sql.

-- Defence in depth: Food Hub tables are read and written by the server only (service role). Row-level
-- security is on with no policy, and the public API roles get no privilege at all on them.
revoke all on table fh_channel_stores, fh_orders, fh_order_events, fh_menus, fh_jobs, fh_kv, fh_activity, fh_users, fh_docs from anon, authenticated;

