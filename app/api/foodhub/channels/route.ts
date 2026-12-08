import { CHANNEL_KEYS, getAdapter } from '@/lib/foodhub/adapters';
import { CHANNEL_LABELS, liveConnectorsGloballyEnabled, publicBaseUrl } from '@/lib/foodhub/config';
import { inScope, withPerm, type AuthUser } from '@/lib/foodhub/auth';
import { ok } from '@/lib/foodhub/http';
import { can } from '@/lib/foodhub/session';
import { VERIFY_KEY, cloverInventorySyncEnabled } from '@/lib/foodhub/clover-sync';
import { cloverReadiness, cloverTokenFor, knownCloverMerchants } from '@/lib/foodhub/pos/clover';
import { cloverAppReadiness, listCloverConnections } from '@/lib/foodhub/pos/clover-oauth';
import { cloverAppsOverview } from '@/lib/foodhub/pos/clover-apps-status';
import { cloverOrderTypesEnabled, cloverRecordPaymentEnabled } from '@/lib/foodhub/pos/clover-books';
import { lastCloverTestOrder } from '@/lib/foodhub/pos/clover-test-order';
import { getRepo } from '@/lib/foodhub/repo';
import { relayReadiness } from '@/lib/foodhub/adapters/relay';
import { lastOrderTimes } from '@/lib/foodhub/order-retry';
import { goLiveFacts } from '@/lib/foodhub/go-live';
import { channelConnection, inboundSecretMissing } from '@/lib/foodhub/channel-connection';
import { GENERATED_SECRET_KEYS } from '@/lib/foodhub/runtime-secrets';
import type { FoodHubJob } from '@/lib/foodhub/types';

export const dynamic = 'force-dynamic';

// A manager limited to some locations sees only the jobs of their own stores. A kept payload that Food Hub could not
// read is tied to no store and can carry another location's customer, so only an account-wide user sees it (the
// webhook inbox follows the same rule: lib/foodhub/inbox.ts).
async function scopedJobs(jobs: FoodHubJob[], actor: AuthUser): Promise<FoodHubJob[]> {
  if (!actor.locations.length) return jobs;
  const where = new Map((await getRepo().listStores()).map((s) => [`${s.channel}:${s.channelStoreId}`, s.locationCode]));
  return jobs.filter((j) => {
    if (j.kind === 'webhook_unparsed') return false;
    const id = (j.request as { channelStoreId?: unknown } | null)?.channelStoreId;
    const loc = typeof id === 'string' ? where.get(`${j.channel}:${id}`) : undefined;
    return Boolean(loc) && inScope(actor, loc);
  });
}

// Behind sign-in. Only the owner (admin) can use `?reveal=1`, which returns the webhook secrets that
// npm run setup generated, so the owner can hand them to each platform from this screen.
// Platform API keys (Uber secret, DoorDash signing secret, JET API key, Clover token) are NEVER returned.
export const GET = withPerm('stores:map', async (req, _ctx, actor) => {
  const url = new URL(req.url);
  const local = ['localhost', '127.0.0.1', '::1'].includes(url.hostname);
  // Without a dashboard password, secrets are only revealed to a browser on this same machine.
  const reveal = url.searchParams.get('reveal') === '1' && can(actor.role, 'admin') && (Boolean(process.env.DASHBOARD_PASSWORD) || local);
  const repo = getRepo();
  const base = publicBaseUrl();
  // Orders arriving are proof the platform reaches us, whatever the outbound keys say (DoorDash used to read "to set up" while its orders came in).
  const last = await lastOrderTimes();
  // Stores linked to a kitchen, per platform (a location manager counts only their own): keys alone are not a connection.
  // A failed read is told apart from "none": the card then says nothing about stores instead of "no store linked".
  const linked = await repo.listStores().then((all) => all.filter((s) => inScope(actor, s.locationCode))).catch(() => null);
  const live = liveConnectorsGloballyEnabled();
  const cloverConfigured = cloverReadiness().configured;
  const generated = new Set<string>(GENERATED_SECRET_KEYS);
  const channels = CHANNEL_KEYS.map((k) => {
    const r = getAdapter(k).readiness();
    const lastOrderAt = last[k] ?? null;
    const receiving = Boolean(lastOrderAt) && Date.now() - Date.parse(lastOrderAt as string) < 7 * 24 * 3600_000;
    const stores = linked ? linked.filter((s) => s.channel === k).length : null;
    return {
      ...r,
      lastOrderAt,
      receiving,
      stores,
      // What is really connected, and the one next step (lib/foodhub/channel-connection.ts). Setting names only, never values.
      connection: stores === null ? null : channelConnection({
        channel: k, label: CHANNEL_LABELS[k], configured: r.configured, canSend: r.canSend, missing: r.missing, viaClover: r.viaClover,
        liveEnabled: live, inboundMissing: inboundSecretMissing(k), stores, lastOrderAt, receiving, cloverConfigured,
      }),
      webhookUrl: `${base}${r.webhookPath}`,
      extraWebhooks: (r.extraWebhooks ?? []).map((w) => ({ label: w.label, url: `${base}${w.path}` })),
      // `generated`: Food Hub creates the value itself at start-up (runtime-secrets.ts); the others come from the host's settings.
      handoff: (r.handoff ?? []).map((h) => ({ label: h.label, envKey: h.envKey, set: Boolean(process.env[h.envKey]), generated: generated.has(h.envKey), value: reveal ? process.env[h.envKey] || '' : undefined })),
    };
  });
  const jobs = await scopedJobs(await repo.listJobs(40), actor);
  return ok({
    mode: repo.mode,
    publicUrl: base,
    liveEnabled: liveConnectorsGloballyEnabled(),
    dashboardProtected: Boolean(process.env.DASHBOARD_PASSWORD),
    clover: {
      ...cloverReadiness(),
      // Merchants with an API token in the environment (CLOVER_ACCESS_TOKEN / CLOVER_MERCHANT_TOKENS): orders reach them too.
      tokenMerchants: knownCloverMerchants().filter((m) => cloverTokenFor(m)).length,
      // Their IDs (not secrets): Settings → Clover app offers them for the owner's test order.
      tokenMerchantIds: can(actor.role, 'admin') ? knownCloverMerchants().filter((m) => cloverTokenFor(m)) : [],
      webhookUrl: `${base}/api/foodhub/webhooks/clover`,
      webhookAuthSet: Boolean(process.env.CLOVER_WEBHOOK_AUTH),
      // The verification code is not a secret (Clover shows it to you too); only shown to owners.
      verification: can(actor.role, 'admin') ? await repo.getKv<{ code: string; at: string }>(VERIFY_KEY).catch(() => null) : null,
      recordPayments: cloverRecordPaymentEnabled(),
      orderTypes: cloverOrderTypesEnabled(),
      inventorySync: cloverInventorySyncEnabled(),
      // Clover App Market app: Site URL + launch path to enter in the Clover developer dashboard, connected merchants.
      app: {
        ...cloverAppReadiness(), connectUrl: `${base}/api/foodhub/clover-connect/start`, merchants: await listCloverConnections().catch(() => []),
        // Last test order that went through every step (created, printed, paid) on any register: "tested end to end".
        testOrder: await lastCloverTestOrder(),
      },
      // Every Clover app this server serves (Food Hub + the AI phone app once its env is set): keys set, addresses,
      // webhook, installs per merchant. Never tokens or secrets.
      apps: await cloverAppsOverview({ showVerification: can(actor.role, 'admin') }).catch(() => []),
    },
    channels,
    // Food Hub Order Relay: partners that push orders (TGTG feed, website…) post to this address.
    relay: {
      ...relayReadiness(),
      // Without FOODHUB_RELAY_SECRET the relay refuses every order (401): no dots that would stand for a token that does not exist.
      webhookUrl: process.env.FOODHUB_RELAY_SECRET
        ? `${base}/api/foodhub/webhooks/relay?token=${reveal ? encodeURIComponent(process.env.FOODHUB_RELAY_SECRET) : '••••••••'}`
        : `${base}/api/foodhub/webhooks/relay`,
      revealed: reveal,
    },
    jobs: jobs.filter((j) => j.kind !== 'webhook_unparsed'),
    unparsed: jobs.filter((j) => j.kind === 'webhook_unparsed'),
    // Settings → Go-live: local Clover routing, saved Uber activation evidence and session-secret status.
    goLive: await goLiveFacts(actor),
  });
});
