'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { Check, Copy, Eye, EyeOff, PlugZap, Printer, RefreshCw, X } from 'lucide-react';
import { Badge, PlatformMark, type Tone } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Banner, Card } from '@/components/ui/card';
import { Table, Td, Th, Tr } from '@/components/ui/table';
import { Select } from '@/components/ui/form';
import { useViewer } from '@/components/shell/viewer';
import { Section, SettingsHead } from '../settings-ui';
import { TgtgEmailSection } from './tgtg-email';
import { DoorDashSandboxTests } from './doordash-sandbox';
import { DoorDashReceiptReview } from './doordash-receipt-review';
import type { ChannelConnection } from '@/lib/foodhub/channel-connection';
import { api } from '@/lib/ui/api';
import { useI18n } from '@/lib/i18n/client';
import { countEn, countFr } from '@/lib/ui/count-label';

type Channel = {
  channel: string; label: string; configured: boolean; canSend: boolean; missing: string[]; note: string; noteFr?: string; viaClover?: boolean; webhookUrl: string;
  extraWebhooks: Array<{ label: string; url: string }>;
  lastOrderAt?: string | null; receiving?: boolean;
  /** Stores linked to a kitchen; null when the list could not be read. */
  stores?: number | null;
  /** What is really connected and the one next step (lib/foodhub/channel-connection.ts); null when the store list could not be read. */
  connection?: ChannelConnection | null;
  handoff: Array<{ label: string; envKey: string; set: boolean; generated?: boolean; value?: string }>;
};
type CloverMerchant = { merchantId: string; name: string | null; connectedAt: string; refreshedAt: string | null; accessExpiresAt: string | null; refreshExpiresAt: string | null; needsReconnect: boolean; status: 'active' | 'pending' };
type CloverApp = { configured: boolean; appId: string | null; missing: string[]; siteUrl: string; launchPath: string; redirectUri: string; connectUrl: string; merchants: CloverMerchant[]; legal?: { privacy: string; terms: string; support: string } };
type Job = { id: string; kind: string; channel: string; status: string; createdAt: string; reference?: string | null; result?: { message?: string } | null; request?: { body?: unknown } | null };
type Data = {
  mode: string; publicUrl: string; liveEnabled: boolean; dashboardProtected: boolean;
  clover: { configured: boolean; injectionEnabled: boolean; missing: string[]; note: string; noteFr?: string; webhookUrl: string; webhookAuthSet: boolean; verification: { code: string; at: string } | null; recordPayments: boolean; orderTypes: boolean; inventorySync: boolean; app?: CloverApp };
  channels: Channel[]; jobs: Job[]; unparsed: Job[];
  relay?: { webhookReady: boolean; callbackReady: boolean; channels: string[]; webhookUrl: string; revealed: boolean };
};

function CopyBtn({ text }: { text: string }) {
  const { t } = useI18n();
  const [done, setDone] = useState(false);
  return (
    <button type="button" onClick={() => { navigator.clipboard?.writeText(text); setDone(true); setTimeout(() => setDone(false), 1500); }}
      className="inline-flex h-7 shrink-0 items-center gap-1 rounded-md border border-line-2 bg-surface px-2 text-xs font-semibold text-ink-2 hover:border-ink-4 hover:text-ink">
      {done ? <Check className="size-3.5 text-go-2" /> : <Copy className="size-3.5" />}{done ? t('Copié', 'Copied') : t('Copier', 'Copy')}
    </button>
  );
}
function UrlRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="mt-2">
      <div className="text-[11px] font-semibold tracking-wide text-ink-3 uppercase">{label}</div>
      <div className="mt-1 flex items-center gap-2"><code className="min-w-0 flex-1 truncate rounded-md bg-sunken px-2 py-1.5 font-mono text-xs text-ink" title={value}>{value}</code><CopyBtn text={value} /></div>
    </div>
  );
}

type TaxCheck = { ok: boolean; error?: string; rates: Array<{ id: string; name: string; percent: number; isDefault: boolean }>; defaultPercent: number; problems: string[]; problemsFr?: string[] };
type LabelReport = { merchantId: string; ok: boolean; error?: string; kitchenLabels: Array<{ id: string; name: string; printers: number }>; items: number; unprinted: Array<{ id: string; name: string }>; unprintedCount: number };

/** Reports Clover's printer label configuration for the selected merchant. */
function CloverPrinting() {
  const { t } = useI18n();
  const { can } = useViewer();
  const [data, setData] = useState<{ merchants: string[]; report: LabelReport | null; taxes?: TaxCheck } | null>(null);
  const [mid, setMid] = useState('');
  const [tag, setTag] = useState('');
  const [busy, setBusy] = useState(false);
  const [checkError, setCheckError] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ tone: 'go' | 'stop'; text: string } | null>(null);
  const readReport = async (m: string) => {
    try {
      const d = await api<{ merchants: string[]; report: LabelReport | null; taxes?: TaxCheck }>(`/api/foodhub/clover-labels${m ? `?merchantId=${encodeURIComponent(m)}` : ''}`);
      const nextMerchant = d.report?.merchantId ?? '';
      const labels = d.report?.kitchenLabels ?? [];
      const selectedLabel = data?.report?.merchantId === nextMerchant ? labels.find((label) => label.id === tag) : undefined;
      setData(d);
      setMid(nextMerchant);
      setTag(selectedLabel?.id ?? labels[0]?.id ?? '');
      setCheckError(null);
    } catch (e) {
      const detail = e instanceof Error ? e.message : String(e);
      setCheckError(t('Impossible de vérifier la couverture actuelle dans Clover.', 'Could not check current coverage in Clover.') + ` ${detail}`);
    }
  };
  const check = async (m = mid) => {
    setBusy(true);
    setMsg(null);
    await readReport(m);
    setBusy(false);
  };
  const r = !checkError && data?.report?.merchantId === mid ? data.report : null;
  const assign = async () => {
    if (busy || !r?.ok || !tag) return;
    const label = r.kitchenLabels.find((l) => l.id === tag)?.name ?? '';
    if (!window.confirm(t(`Ajouter l’étiquette « ${label} » aux ${r.unprintedCount} articles dans Clover ?`, `Add the "${label}" label to the ${r.unprintedCount} items in Clover?`))) return;
    setBusy(true);
    setMsg(null);
    try {
      const res = await api<{ added: number; label: string }>('/api/foodhub/clover-labels', { method: 'POST', json: { merchantId: r.merchantId, tagId: tag, all: true } });
      setMsg({ tone: 'go', text: t(`Clover a accepté la demande d’ajout de l’étiquette « ${res.label} » pour ${countFr(res.added, 'article')}.`, `Clover accepted the “${res.label}” label request for ${countEn(res.added, 'item')}.`) });
    } catch (e) {
      setMsg({ tone: 'stop', text: e instanceof Error ? e.message : String(e) });
    } finally {
      await readReport(r.merchantId);
      setBusy(false);
    }
  };
  return (
    <div className="mt-5 border-t border-line pt-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2 font-bold text-ink"><Printer className="size-4" />{t('Vérification Clover : impression en cuisine et taxes', 'Clover check: kitchen printing and taxes')}</div>
          <div className="text-[13px] text-ink-3">{t('Vérifiez les étiquettes reliées aux imprimantes dans Clover. Pour confirmer l’impression, observez le ticket en cuisine lors d’un essai autorisé. Pour corriger les taxes, ouvrez Clover → Configuration → Taxes et frais.', 'Check the labels linked to printers in Clover. To confirm printing, check the kitchen ticket during an authorized test. To correct taxes, open Clover → Setup → Taxes & Fees.')}</div>
        </div>
        <div className="flex items-center gap-2">
          {data && data.merchants.length > 1 && <Select selectSize="sm" value={mid} disabled={busy} onChange={(e) => { setMid(e.target.value); void check(e.target.value); }}>{data.merchants.map((m) => <option key={m} value={m}>{m}</option>)}</Select>}
          <Button variant="outline" disabled={busy} loading={busy && !r} onClick={() => check()}>{t('Vérifier', 'Check')}</Button>
        </div>
      </div>
      {msg && <Banner tone={msg.tone} className="mt-3">{msg.text}</Banner>}
      {checkError && <Banner tone="stop" className="mt-3">{checkError}</Banner>}
      {data && !checkError && !data.report && <Banner tone="info" className="mt-3">{t('Aucun marchand Clover branché.', 'No Clover merchant connected.')}</Banner>}
      {r && !r.ok && <Banner tone="stop" className="mt-3">{r.error}</Banner>}
      {r && data?.taxes?.ok && (
        <div className="mt-3 text-[13px]">
          {data.taxes.problems.length
            ? <Banner tone="stop"><strong>{t('Taxes Clover à vérifier :', 'Clover taxes to check:')}</strong> {t((data.taxes.problemsFr ?? data.taxes.problems).join(' '), data.taxes.problems.join(' '))} <span className="text-ink-3">({data.taxes.rates.map((x) => `${x.name} ${x.percent}%${x.isDefault ? ' ✓' : ''}`).join(' · ')})</span></Banner>
            : <Banner tone="go">{t(`Taxes par défaut : ${data.taxes.defaultPercent} % (TPS + TVQ).`, `Default taxes: ${data.taxes.defaultPercent}% (GST + QST).`)}</Banner>}
        </div>
      )}
      {r?.ok && (
        <div className="mt-3 space-y-2 text-[13px]">
          {r.kitchenLabels.length === 0 && <Banner tone="warn">{t('Aucune étiquette n’est reliée à une imprimante. Dans Clover : Configuration → Imprimantes → Reçus de commande → étiquettes.', 'No label is linked to a printer. In Clover: Setup → Printers → Order receipts → labels.')}</Banner>}
          {r.items === 0 ? <Banner tone="info">{t('Aucun article actif à vérifier.', 'No active items to check.')}</Banner> : r.unprintedCount === 0
            ? <Banner tone="go">{t(`Étiquette reliée à une imprimante de cuisine pour ${countFr(r.items, 'article')} sur ${r.items}.`, `Kitchen printer label assigned to ${r.items} of ${countEn(r.items, 'item')}.`)}</Banner>
            : <Banner tone="warn">{t(`${countFr(r.unprintedCount, 'article')} sur ${r.items} sans étiquette reliée à une imprimante de cuisine.`, `Missing kitchen printer label on ${r.unprintedCount} of ${countEn(r.items, 'item')}.`)} {r.unprinted.slice(0, 12).map((i) => i.name).join(', ')}{r.unprintedCount > 12 ? '…' : ''}</Banner>}
          {r.unprintedCount > 0 && r.kitchenLabels.length > 0 && can('admin') && (
            <div className="flex flex-wrap items-center gap-2">
              <Select selectSize="sm" value={tag} disabled={busy} onChange={(e) => setTag(e.target.value)}>{r.kitchenLabels.map((l) => <option key={l.id} value={l.id}>{l.name} ({l.printers} {t('imprimante(s)', 'printer(s)')})</option>)}</Select>
              <Button loading={busy} onClick={assign}>{t(`Ajouter l’étiquette aux ${r.unprintedCount} articles`, `Add the label to the ${r.unprintedCount} items`)}</Button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

type InboxEntry = { requiresDoorDashRouteConfirmation?: boolean; id: string; channel: string; kind: string; reference: string | null; status: 'received' | 'processing' | 'done' | 'failed'; receivedAt: string; updatedAt: string; attempts: number; nextAt?: string | null; lastError?: string | null; result?: string | null; orderId?: string | null };
type InboxData = { received: number; stuck: number; failed: number; waiting: number; lastAt: string | null; entries: InboxEntry[] };

/**
 * Webhook inbox: every platform message is saved before Food Hub answers; what still needs a look is listed here with
 * Replay (an order is never duplicated — same platform + order id = same order).
 */
function WebhookInbox({ unparsed, onChanged }: { unparsed: Job[]; onChanged: () => void }) {
  const { t, loc } = useI18n();
  const { allLocations, viewer } = useViewer();
  const canConfirmDoorDash = viewer.role === 'owner' && allLocations && !viewer.device;
  const [data, setData] = useState<InboxData | null>(null);
  const [busy, setBusy] = useState('');
  const [msg, setMsg] = useState<{ tone: 'go' | 'stop'; text: string } | null>(null);
  const load = useCallback(() => api<{ inbox: InboxData }>('/api/foodhub/inbox').then((d) => setData(d.inbox)).catch(() => undefined), []);
  useEffect(() => { void load(); }, [load]);
  const replay = async (json: { id?: string; jobId?: string }) => {
    setBusy(json.id ?? json.jobId ?? ''); setMsg(null);
    try {
      const r = await api<{ entry: InboxEntry | null }>('/api/foodhub/inbox', { method: 'POST', json });
      const okDone = r.entry?.status === 'done';
      setMsg({ tone: okDone ? 'go' : 'stop', text: okDone ? t(`Traité : ${r.entry?.result ?? ''}`, `Processed: ${r.entry?.result ?? ''}`) : t(`Toujours en échec : ${r.entry?.lastError ?? ''}`, `Still failing: ${r.entry?.lastError ?? ''}`) });
      await load(); onChanged();
    } catch (e) { setMsg({ tone: 'stop', text: e instanceof Error ? e.message : String(e) }); } finally { setBusy(''); }
  };
  const when = (iso: string) => new Date(iso).toLocaleString(loc, { dateStyle: 'short', timeStyle: 'short' });
  const status = (e: InboxEntry): [Tone, string] => e.requiresDoorDashRouteConfirmation
    ? ['wait', t('Destination à confirmer', 'Destination needs confirmation')]
    : e.status === 'failed'
    ? (e.nextAt ? ['wait', t('Nouvel essai auto', 'Auto retry')] : ['stop', t('À rejouer', 'Needs replay')])
    : e.status === 'done' ? ['go', t('Traité', 'Processed')] : ['info', t('En cours', 'In progress')];
  const open = data?.entries ?? [];
  return (
    <Section icon={<RefreshCw className="size-5" />} title={t('Boîte de réception des webhooks', 'Webhook inbox')}
      subtitle={t('Chaque message d’Uber Eats, DoorDash, Skip, TGTG et du relais est enregistré avant que Food Hub réponde, puis traité. Un message interrompu ou en échec est repris tout seul (30 s, 2 min) ; sinon, « Rejouer ». Une commande n’est jamais créée deux fois.',
        'Every Uber Eats, DoorDash, Skip, TGTG and relay message is saved before Food Hub answers, then processed. An interrupted or failed one is taken again by itself (30 s, 2 min); otherwise, “Replay”. An order is never created twice.')}
      right={<div className="flex flex-wrap gap-1.5">
        <Badge tone={data && (data.failed || data.stuck) ? 'stop' : 'go'}>{data ? (data.failed + data.stuck ? t(`${data.failed + data.stuck} à voir`, `${data.failed + data.stuck} to check`) : t('Rien en attente', 'Nothing pending')) : '…'}</Badge>
        {data && data.waiting > 0 && <Badge tone="wait">{t(`${data.waiting} nouvel(s) essai(s) prévu(s)`, `${data.waiting} retry(ies) scheduled`)}</Badge>}
      </div>}>
      {msg && <Banner tone={msg.tone} className="mb-3">{msg.text}</Banner>}
      {data?.lastAt && <p className="mb-3 text-xs text-ink-3">{t('Dernier message reçu :', 'Last message received:')} {when(data.lastAt)}</p>}
      {open.length === 0 ? <p className="text-sm text-ink-3">{t('Aucun message en attente ni en échec.', 'No message waiting or failing.')}</p> : (
        <div className="-mx-5 -my-4">
          <Table>
            <thead><tr><Th>{t('Reçu', 'Received')}</Th><Th>{t('Plateforme', 'Platform')}</Th><Th>{t('Référence', 'Reference')}</Th><Th>{t('Statut', 'Status')}</Th><Th>{t('Détail', 'Detail')}</Th><Th /></tr></thead>
            <tbody>{open.map((e) => {
              const [tone, label] = status(e);
              return (
                <Tr key={e.id}>
                  <Td className="whitespace-nowrap text-ink-3">{when(e.receivedAt)}</Td>
                  <Td><PlatformMark channel={e.channel} size="xs" /></Td>
                  <Td className="max-w-40 truncate font-mono text-xs" title={e.reference ?? ''}>{e.reference ?? '—'}</Td>
                  <Td><Badge tone={tone}>{label}</Badge><div className="mt-0.5 text-[11px] text-ink-3">{t(`${e.attempts} essai(s)`, `${e.attempts} attempt(s)`)}{e.nextAt ? ` · ${t('prochain', 'next')} ${new Date(e.nextAt).toLocaleTimeString(loc, { hour: '2-digit', minute: '2-digit', second: '2-digit' })}` : ''}</div></Td>
                  <Td className="max-w-md text-xs text-ink-2">{e.lastError ?? e.result ?? ''}</Td>
                  <Td align="right">{e.requiresDoorDashRouteConfirmation === true
                    ? canConfirmDoorDash
                      ? <DoorDashReceiptReview id={e.id} reference={e.reference} onProcessed={(done, detail) => {
                        setMsg({ tone: done ? 'go' : 'stop', text: done ? t('Commande traitée.', 'Order processed.') : detail || t('Commande en attente de vérification.', 'Order awaiting review.') });
                        void load(); onChanged();
                      }} />
                      : <span className="text-small text-ink-2">{t('Vérification du propriétaire requise', 'Owner verification required')}</span>
                    : <Button size="sm" variant="outline" loading={busy === e.id} onClick={() => replay({ id: e.id })} icon={<RefreshCw className="size-4" />}>{t('Rejouer', 'Replay')}</Button>}</Td>
                </Tr>
              );
            })}</tbody>
          </Table>
        </div>
      )}
      {unparsed.length > 0 && (
        <div className="mt-5 border-t border-line pt-4">
          <div className="font-bold text-ink">{t(`Messages illisibles gardés (${unparsed.length})`, `Kept unreadable payloads (${unparsed.length})`)}</div>
          <p className="mb-2 text-[13px] text-ink-3">{t('Arrivés mais pas reconnus. Rien n’est perdu : après une mise à jour du lecteur ou un magasin relié, « Rejouer » les relit.', 'They arrived but were not recognised. Nothing is lost: after a reader update or a store mapping, “Replay” reads them again.')}</p>
          <div className="space-y-2">{unparsed.slice(0, 5).map((j) => (
            <div key={j.id} className="rounded-md border border-line">
              <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-xs">
                <span className="flex items-center gap-2"><PlatformMark channel={j.channel} size="xs" /><span className="text-ink-3">{when(j.createdAt)}</span><span className="text-ink-2">{(j.result as { reason?: string } | null | undefined)?.reason ?? ''}</span></span>
                {j.status !== 'done' ? <Button size="xs" variant="outline" loading={busy === j.id} onClick={() => replay({ jobId: j.id })}>{t('Rejouer', 'Replay')}</Button> : <Badge tone="go">{t('Rejoué', 'Replayed')}</Badge>}
              </div>
              <pre className="scrollbar-thin max-h-40 overflow-auto rounded-b-md bg-ink p-3 font-mono text-[11px] text-canvas">{JSON.stringify(j.request?.body, null, 2)}</pre>
            </div>
          ))}</div>
        </div>
      )}
    </Section>
  );
}

export default function ChannelsSettingsPage() {
  const { t, loc } = useI18n();
  const { can } = useViewer();
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState('');
  const [revealed, setRevealed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [flash, setFlash] = useState<{ tone: 'go' | 'stop'; text: string } | null>(null);
  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    const okMid = q.get('clover_connected'); const err = q.get('clover_error');
    if (okMid) setFlash({ tone: 'go', text: `Clover ${okMid} ✓` });
    else if (err) setFlash({ tone: 'stop', text: err });
  }, []);
  const disconnect = async (mid: string) => {
    if (!window.confirm(t(`Débrancher le marchand Clover ${mid} ? Ses jetons sont supprimés et rien ne lui est plus envoyé.`, `Disconnect Clover merchant ${mid}? Its tokens are deleted and nothing is sent to it any more.`))) return;
    try { await api('/api/foodhub/clover-connect/merchants', { method: 'DELETE', body: JSON.stringify({ merchantId: mid }) }); await load(revealed); }
    catch (e) { setError(e instanceof Error ? e.message : String(e)); }
  };
  const approve = async (mid: string) => {
    try { await api('/api/foodhub/clover-connect/merchants', { method: 'POST', body: JSON.stringify({ merchantId: mid }) }); await load(revealed); }
    catch (e) { setError(e instanceof Error ? e.message : String(e)); }
  };
  const load = useCallback((reveal = false) => { setBusy(true); return api<Data>(`/api/foodhub/channels${reveal ? '?reveal=1' : ''}`).then((d) => { setData(d); setRevealed(reveal); setError(''); }).catch((e) => setError(e instanceof Error ? e.message : String(e))).finally(() => setBusy(false)); }, []);
  useEffect(() => { if (can('stores:map')) load(); }, [load, can]);

  if (!can('stores:map')) return <div><SettingsHead title={t('Plateformes et Clover', 'Platforms & Clover')} /><Banner tone="info">{t('Réservé aux gérants et au propriétaire.', 'Managers and owner only.')}</Banner></div>;
  if (!data) return <div><SettingsHead title={t('Plateformes et Clover', 'Platforms & Clover')} />{error ? <Banner tone="stop">{error}</Banner> : <div className="h-96 animate-pulse rounded-lg bg-sunken" />}</div>;

  // The badge comes from the facts (keys, webhook secret, live switch, stores, last order): keys alone never read "Live".
  const state = (c: Channel): [Tone, string] => c.connection ? [c.connection.tone, t(c.connection.labelFr, c.connection.labelEn)] : c.channel === 'tgtg'
    ? (c.configured ? ['info', t('Réception seulement', 'Inbound only')] : ['neutral', t('Optionnel', 'Optional')])
    : c.viaClover ? ['info', t('Relié par Clover', 'Linked through Clover')]
    : c.canSend ? ['go', t('En direct', 'Live')] : c.receiving && !c.configured ? ['info', t('Reçoit des commandes · envoi à brancher', 'Receiving orders · sending not connected')] : c.configured ? ['wait', t('Prêt, pas en direct', 'Ready, not live')] : ['stop', t('À configurer', 'Needs setup')];

  return (
    <div>
      <SettingsHead title={t('Plateformes et Clover', 'Platforms & Clover')} intro={<>{t('Vos branchements directs — aucun agrégateur. Donnez à chaque plateforme les adresses et secrets ci-dessous. Les clés d’API se mettent avec', 'Your own direct connections — no aggregator. Give each platform the URLs and secrets below. API keys go in with')} <code className="rounded bg-sunken px-1 text-xs">npm run setup</code> {t('ou dans l’hébergeur, jamais dans le clavardage.', 'or the hosting settings, never in chat.')}</>}
        right={<>{can('admin') && <Button variant="outline" onClick={() => load(!revealed)} icon={revealed ? <EyeOff className="size-4" /> : <Eye className="size-4" />}>{revealed ? t('Cacher les secrets', 'Hide secrets') : t('Afficher les secrets', 'Show secrets')}</Button>}<Button variant="ghost" loading={busy} onClick={() => load(revealed)} icon={<RefreshCw className="size-4" />}>{t('Actualiser', 'Refresh')}</Button></>} />
      {error && <Banner tone="stop" className="mb-4">{error}</Banner>}
      {flash && <Banner tone={flash.tone} className="mb-4">{flash.tone === 'go' ? t('Marchand Clover branché : ', 'Clover merchant connected: ') : ''}{flash.text}</Banner>}
      {data.mode === 'memory' && <Banner tone="warn" className="mb-4">{t('Mode démo (mémoire) : rien n’est gardé au redémarrage. Branchez Supabase pour la production.', 'Demo mode (memory): nothing is kept across restarts. Connect Supabase for production.')}</Banner>}
      {!data.liveEnabled && <Banner tone="warn" className="mb-4 wrap-anywhere">{t('Mode sécurité (LIVE_CONNECTORS_GLOBAL_ENABLED=false) : les commandes arrivent, mais rien n’est envoyé aux plateformes tant que ce n’est pas activé.', 'Safe mode (LIVE_CONNECTORS_GLOBAL_ENABLED=false): orders still arrive, but nothing is sent to the platforms until you switch it on.')}</Banner>}
      {!data.dashboardProtected && <Banner tone="warn" className="mb-4">{t('Aucun DASHBOARD_PASSWORD : définissez-en un avant la mise en service (compte de secours et signature des sessions).', 'No DASHBOARD_PASSWORD: set one before going live (recovery login and session signing).')}</Banner>}

      <Section icon={<PlatformMark channel="clover" size="sm" />} title={t('Clover (caisse)', 'Clover POS')} subtitle={t(data.clover.noteFr ?? data.clover.note, data.clover.note) + (!data.clover.injectionEnabled ? ` ${t('Injection désactivée (FOODHUB_POS_INJECTION=off).', 'Injection is OFF (FOODHUB_POS_INJECTION=off).')}` : '')}
        right={data.clover.configured ? <Badge tone="go">{t('Branché', 'Connected')}</Badge> : <Badge tone="wait">{t('Pas configuré', 'Not configured')}</Badge>}>
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
          <ul className="space-y-2 text-[13px] text-ink-2">
            <li className="flex gap-2"><Badge tone={data.clover.recordPayments ? 'go' : 'neutral'}>{data.clover.recordPayments ? 'ON' : 'OFF'}</Badge>{t('Commandes livraison enregistrées payées, avec un mode de paiement par plateforme ; annulées avant la sortie = retirées de la caisse.', 'Delivery orders recorded as paid, with a tender per platform; cancelled before leaving = removed from the register.')}</li>
            <li className="flex gap-2"><Badge tone={data.clover.orderTypes ? 'go' : 'neutral'}>{data.clover.orderTypes ? 'ON' : 'OFF'}</Badge>{t('Type de commande par plateforme sur chaque commande Clover.', 'Order type per platform on every Clover order.')}</li>
            <li className="flex gap-2"><Badge tone={data.clover.inventorySync ? 'go' : 'neutral'}>{data.clover.inventorySync ? 'ON' : 'OFF'}</Badge>{t('Rupture dans Clover → 86 sur toutes les plateformes ; changements de prix signalés.', 'Out of stock in Clover → 86 on every platform; price changes flagged.')}</li>
          </ul>
          <div>
            <UrlRow label={t('Adresse webhook Clover (événements : Inventaire)', 'Clover webhook URL (events: Inventory)')} value={data.clover.webhookUrl} />
            <div className="mt-3 text-[11px] font-semibold tracking-wide text-ink-3 uppercase">{t('Code de vérification', 'Verification code')}</div>
            <div className="mt-1 text-[13px]">{data.clover.verification ? <><code className="rounded bg-sunken px-1.5 py-0.5 font-mono">{data.clover.verification.code}</code> <span className="text-ink-3">— {t('collez-le dans le tableau de bord développeur Clover', 'paste it in the Clover developer dashboard')} ({new Date(data.clover.verification.at).toLocaleString(loc, { dateStyle: 'medium', timeStyle: 'short' })})</span></> : <span className="text-ink-3">{t('Apparaît ici après avoir enregistré l’adresse dans Clover.', 'Appears here after you save the URL in Clover.')}</span>}</div>
            <div className="mt-3 text-[13px]">X-Clover-Auth : {data.clover.webhookAuthSet ? <Badge tone="go">{t('défini', 'set')}</Badge> : <span className="text-ink-3">{t('copiez le code d’authentification de Clover dans CLOVER_WEBHOOK_AUTH (npm run setup).', 'copy Clover’s auth code into CLOVER_WEBHOOK_AUTH (npm run setup).')}</span>}</div>
          </div>
        </div>
        {data.clover.app && (
          <div className="mt-5 border-t border-line pt-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="font-bold text-ink">{t('Application Clover « TAKATAK Food Hub »', 'Clover app “TAKATAK Food Hub”')}</div>
                <div className="text-[13px] text-ink-3">{data.clover.app.configured
                  ? t('Chaque marchand Clover se branche en un clic (ou en ouvrant l’app depuis Clover). Les jetons se renouvellent seuls.', 'Each Clover merchant connects in one click (or by opening the app from Clover). Tokens renew by themselves.')
                  : t('Ajoutez l’App ID et l’App Secret de Clover (CLOVER_CLIENT_ID / CLOVER_CLIENT_SECRET) avec npm run setup.', 'Add Clover’s App ID and App Secret (CLOVER_CLIENT_ID / CLOVER_CLIENT_SECRET) with npm run setup.')}</div>
              </div>
              {data.clover.app.configured && <a href={data.clover.app.connectUrl} className="inline-flex h-9 items-center gap-2 rounded-md bg-ink px-3 text-sm font-semibold text-surface hover:opacity-90"><PlugZap className="size-4" />{t('Brancher un marchand Clover', 'Connect a Clover merchant')}</a>}
            </div>
            <div className="mt-2 grid grid-cols-1 gap-x-5 lg:grid-cols-2">
              <UrlRow label={t('Site URL (développeur Clover → REST Configuration)', 'Site URL (Clover developer → REST Configuration)')} value={data.clover.app.siteUrl} />
              <UrlRow label={t('Alternate Launch Path', 'Alternate Launch Path')} value={data.clover.app.launchPath} />
            </div>
            <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-[13px] text-ink-3">
              {data.clover.app.appId && <span>App ID : <code className="rounded bg-sunken px-1 font-mono">{data.clover.app.appId}</code></span>}
              {can('admin') && <Link href="/settings/clover-app" className="font-semibold text-ink-2 underline-offset-4 hover:underline">{t('Fiche App Market et soumission →', 'App Market listing and submission →')}</Link>}
            </div>
            {data.clover.app.legal && (
              <div className="mt-2 grid grid-cols-1 gap-x-5 lg:grid-cols-3">
                <UrlRow label={t('Politique de confidentialité', 'Privacy policy')} value={data.clover.app.legal.privacy} />
                <UrlRow label={t('Conditions (CLUF)', 'Terms (EULA)')} value={data.clover.app.legal.terms} />
                <UrlRow label={t('Page de soutien', 'Support page')} value={data.clover.app.legal.support} />
              </div>
            )}
            {data.clover.app.merchants.some((m) => m.status === 'pending') && <Banner tone="warn" className="mt-3">{t('Un marchand a ouvert l’app depuis Clover et attend votre approbation. Rien ne lui est envoyé avant que vous l’approuviez.', 'A merchant opened the app from Clover and is waiting for your approval. Nothing is sent to it until you approve it.')}</Banner>}
            {data.clover.app.merchants.length > 0 && (
              <Table className="mt-3">
                <thead><tr><Th>{t('Marchand', 'Merchant')}</Th><Th>{t('Branché le', 'Connected')}</Th><Th>{t('État', 'Status')}</Th><Th /></tr></thead>
                <tbody>
                  {data.clover.app.merchants.map((m) => (
                    <Tr key={m.merchantId}>
                      <Td><div className="font-semibold text-ink">{m.name || m.merchantId}</div><div className="font-mono text-xs text-ink-3">{m.merchantId}</div></Td>
                      <Td>{new Date(m.connectedAt).toLocaleString(loc, { dateStyle: 'medium', timeStyle: 'short' })}</Td>
                      <Td>{m.status === 'pending' ? <Badge tone="wait">{t('En attente', 'Pending')}</Badge> : m.needsReconnect ? <Badge tone="stop">{t('À rebrancher', 'Reconnect')}</Badge> : <Badge tone="go">{t('Actif', 'Active')}</Badge>}</Td>
                      <Td><div className="flex justify-end gap-1">{can('admin') && m.status === 'pending' && <Button variant="outline" onClick={() => approve(m.merchantId)}>{t('Approuver', 'Approve')}</Button>}{can('admin') && <Button variant="ghost" onClick={() => disconnect(m.merchantId)}>{m.status === 'pending' ? t('Refuser', 'Decline') : t('Débrancher', 'Disconnect')}</Button>}</div></Td>
                    </Tr>
                  ))}
                </tbody>
              </Table>
            )}
          </div>
        )}
        {data.clover.configured && <CloverPrinting />}
      </Section>

      <div className="mb-5 grid grid-cols-1 gap-4 lg:grid-cols-2">
        {data.channels.map((c) => {
          const [tone, label] = state(c);
          return (
            <Card key={c.channel} className="p-5">
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-2.5"><PlatformMark channel={c.channel} size="md" /><span className="font-extrabold text-ink">{c.label}</span></div>
                <Badge tone={tone}>{label}</Badge>
              </div>
              <p className="mt-2 text-[13px] leading-relaxed text-ink-3">{t(c.noteFr ?? c.note, c.note)}</p>
              {c.lastOrderAt && <p className="mt-1 text-xs font-semibold text-ink-2" data-testid="channel-last-order">{t('Dernière commande reçue', 'Last order received')} · <time dateTime={c.lastOrderAt}>{new Date(c.lastOrderAt).toLocaleString(loc, { dateStyle: 'medium', timeStyle: 'short' })}</time></p>}
              {c.connection && c.connection.checks.length > 1 && (
                <ul className="mt-3 space-y-1 text-[13px]" data-testid={`channel-checks-${c.channel}`}>
                  {c.connection.checks.map((k) => (
                    <li key={k.key} className="flex items-start gap-2">
                      {k.ok ? <Check className="mt-0.5 size-4 shrink-0 text-go-2" aria-hidden /> : <X className="mt-0.5 size-4 shrink-0 text-stop" aria-hidden />}
                      <span className="sr-only">{k.ok ? t('Fait :', 'Done:') : t('À faire :', 'To do:')}</span>
                      <span className={k.ok ? 'text-ink-2' : 'font-semibold text-ink wrap-anywhere'}>{t(k.fr, k.en)}</span>
                    </li>
                  ))}
                </ul>
              )}
              {c.connection?.nextEn && (
                <p className="mt-2 rounded-md bg-sunken px-3 py-2 text-[13px] text-ink wrap-anywhere" data-testid={`channel-next-${c.channel}`}>
                  <strong>{t('Prochaine étape : ', 'Next step: ')}</strong>{t(c.connection.nextFr ?? c.connection.nextEn, c.connection.nextEn)}
                </p>
              )}
              {c.stores === null && <p className="mt-2 text-xs font-semibold text-stop">{t('La liste des magasins n’a pas pu être lue : l’état des branchements n’est pas affiché. Actualisez.', 'The store list could not be read: the connection status is not shown. Refresh.')}</p>}
              {!c.connection && c.missing.length > 0 && (
                <p className="mt-2 flex flex-wrap items-baseline gap-1 text-xs text-ink-3">
                  <span>{t('Manque :', 'Missing:')}</span>
                  {c.missing.map((m) => <code key={m} className="max-w-full rounded bg-sunken px-1 font-mono wrap-anywhere">{m}</code>)}
                </p>
              )}
              <UrlRow label={c.extraWebhooks.length ? t('Webhook des commandes', 'Order webhook URL') : t('Adresse webhook', 'Webhook URL')} value={c.webhookUrl} />
              {c.extraWebhooks.map((w) => <UrlRow key={w.url} label={w.label} value={w.url} />)}
              {c.handoff.map((h) => (
                <div key={h.envKey} className="mt-2">
                  <div className="text-[11px] font-semibold tracking-wide text-ink-3 uppercase">{h.label}</div>
                  {!h.set ? <p className="mt-1 text-xs font-semibold text-stop wrap-anywhere">{h.generated
                    ? t(`Absent (${h.envKey}). Food Hub le crée au démarrage : redémarrez le serveur, ou lancez npm run setup sur un poste.`, `Missing (${h.envKey}). Food Hub creates it at start-up: restart the server, or run npm run setup on a workstation.`)
                    : t(`Pas réglé : ajoutez ${h.envKey} dans les réglages de l’hébergeur (Food Hub ne le crée pas tout seul).`, `Not set: add ${h.envKey} in the hosting settings (Food Hub does not create it by itself).`)}</p>
                    : h.value ? <div className="mt-1 flex items-center gap-2"><code className="min-w-0 flex-1 truncate rounded-md bg-sunken px-2 py-1.5 font-mono text-xs">{h.value}</code><CopyBtn text={h.value} /></div>
                    : <div className="mt-1 font-mono text-xs text-ink-3">•••••••• <span className="font-sans">({t('Afficher les secrets', 'Show secrets')})</span></div>}
                </div>
              ))}
            </Card>
          );
        })}
      </div>


      <TgtgEmailSection />

      {data.relay && (
        <Section icon={<PlugZap className="size-5" />} title={t('Relais de commandes Food Hub', 'Food Hub Order Relay')}
          subtitle={t('Pour un partenaire qui envoie ses commandes (ex. flux Too Good To Go) : il les envoie à cette adresse et Food Hub les traite comme les autres (ticket Clover, écran cuisine, alertes). Format compatible UrbanPiper « Order Relay ». Magasins à relier sous l’identifiant relay:<id>.',
            'For a partner that pushes its orders (e.g. a Too Good To Go feed): it posts them to this address and Food Hub handles them like any other (Clover ticket, kitchen screen, alerts). UrbanPiper "Order Relay" compatible format. Map its stores as relay:<id>.')}>
          <Card className="space-y-3 p-4">
            {!data.relay.webhookReady && <Banner tone="stop">{t('Le relais refuse toutes les commandes : son jeton (FOODHUB_RELAY_SECRET) est absent. Food Hub le crée au démarrage : redémarrez le serveur, puis revenez ici pour copier l’adresse complète.', 'The relay refuses every order: its token (FOODHUB_RELAY_SECRET) is missing. Food Hub creates it at start-up: restart the server, then come back here to copy the full address.')}</Banner>}
            <UrlRow label={data.relay.webhookReady ? t('Adresse du relais (avec le jeton)', 'Relay address (with token)') : t('Adresse du relais (jeton absent)', 'Relay address (token missing)')} value={data.relay.webhookUrl} />
            {data.relay.webhookReady && !data.relay.revealed && <p className="text-xs text-ink-3">{t('Cliquez « Afficher les secrets » pour voir le jeton complet.', 'Click “Show secrets” to see the full token.')}</p>}
            <p className="text-sm text-ink-2">
              {t('Plateformes acceptées par le relais : ', 'Platforms accepted on the relay: ')}<strong>{data.relay.channels.join(', ') || '—'}</strong>
              {' · '}
              {data.relay.callbackReady
                ? t('Accepter / Prête / Refuser sont renvoyés à l’adresse de retour du partenaire.', 'Accept / Ready / Reject are sent back to the partner’s callback address.')
                : t('Accepter / Prête restent dans Food Hub et Refuser est bloqué — annulez chez le partenaire (aucune adresse de retour : FOODHUB_RELAY_CALLBACK_URL).', 'Accept / Ready stay in Food Hub and Reject is blocked — cancel on the partner side (no callback address: FOODHUB_RELAY_CALLBACK_URL).')}
            </p>
          </Card>
        </Section>
      )}

      <DoorDashSandboxTests />

      <WebhookInbox unparsed={data.unparsed} onChanged={() => load(revealed)} />

      <Section icon={<PlugZap className="size-5" />} title={t('Derniers envois aux plateformes', 'Recent platform jobs')} subtitle={t('Menus, ruptures, pauses, acceptations : chaque action envoyée et sa réponse. Rien n’est affiché comme fait si la plateforme ne l’a pas reçu.', 'Menus, 86s, pauses, accepts: every action sent and its answer. Nothing is shown as done if the platform did not get it.')}>
        {data.jobs.length === 0 ? <p className="text-sm text-ink-3">{t('Aucune action pour l’instant.', 'No action yet.')}</p> : (
          <div className="-mx-5 -my-4">
            <Table>
              <thead><tr><Th>{t('Quand', 'When')}</Th><Th>{t('Action', 'Kind')}</Th><Th>{t('Plateforme', 'Platform')}</Th><Th>{t('Statut', 'Status')}</Th><Th>{t('Détail', 'Detail')}</Th></tr></thead>
              <tbody>{data.jobs.map((j) => (
                <Tr key={j.id}>
                  <Td className="whitespace-nowrap text-ink-3">{new Date(j.createdAt).toLocaleString(loc, { dateStyle: 'short', timeStyle: 'short' })}</Td>
                  <Td className="font-mono text-xs">{j.kind}</Td>
                  <Td>{j.channel ? <PlatformMark channel={j.channel} size="xs" /> : '—'}</Td>
                  <Td><Badge tone={j.status === 'error' ? 'stop' : j.status === 'done' ? 'go' : 'wait'}>{j.status === 'error' ? t('Erreur', 'Error') : j.status === 'done' ? t('Reçu', 'Received') : t('En file', 'Queued')}</Badge></Td>
                  <Td className="max-w-md text-xs text-ink-2">{j.result?.message || ''}{j.reference ? ` · ref ${j.reference}` : ''}</Td>
                </Tr>
              ))}</tbody>
            </Table>
          </div>
        )}
      </Section>

      <p className="text-xs text-ink-3">{t('Adresse publique :', 'Public URL:')} <code className="font-mono">{data.publicUrl}</code></p>
    </div>
  );
}
