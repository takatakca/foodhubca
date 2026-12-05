'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, Flame, Pause, Play, Snowflake, Store as StoreIcon } from 'lucide-react';
import { Badge, PlatformTag } from '@/components/ui/badge';
import { Button, ButtonLink } from '@/components/ui/button';
import { Banner, Card, EmptyState, PageHeader, Skeleton } from '@/components/ui/card';
import { BrandMark } from '@/components/ui/brand-mark';
import { BrandList, PlatformLegend } from '@/components/live/brand-list';
import { Chips, Input } from '@/components/ui/form';
import { Modal } from '@/components/ui/overlay';
import { useToast } from '@/components/ui/toast';
import { DraftRestoredBanner, SaveChip } from '@/components/ui/save-chip';
import { Hint } from '@/components/help/hint';
import { refreshEverything, usePulse, useRefreshOn } from '@/components/live/pulse';
import { shortLoc, useViewer } from '@/components/shell/viewer';
import { StoreStatus } from '@/components/stores/store-status';
import { StoresTabs } from './stores-tabs';
import { api, ApiError, timeOf } from '@/lib/ui/api';
import { sameValue } from '@/lib/ui/autosave-core';
import { useAutosave } from '@/lib/ui/use-autosave';
import { useUndo } from '@/lib/ui/use-undo';
import { useI18n, useProduct } from '@/lib/i18n/client';
import { countEn, countFr } from '@/lib/ui/count-label';
import type { ChannelStore, PlatformStatus } from '@/lib/foodhub/types';
import { storePauseDeadline, storeStatusEvidence } from '@/lib/foodhub/store-availability/status-evidence';
import type { CommandCenter } from '@/lib/foodhub/command';
import { brandRows, channelName, storesOfLocation } from '@/lib/foodhub/scope';
import { pendingSkipStatus, skipStatusRequestText } from '@/lib/foodhub/store-availability/skip-status-request';
import { storeStatusFeedback } from '@/lib/foodhub/store-availability/status-action-feedback';

type PrepSetting = { normal: number; busy: number; isBusy: boolean };
/** Body of POST /api/foodhub/prep: minutes and/or busy mode for one location. */
type PrepPatch = { locationCode: string; normal?: number | null; busy?: number | null; isBusy?: boolean };
/** The two prep times of one location, as typed (null = field emptied while typing). */
type PrepTimes = { normal: number | null; busy: number | null };
/** What the server keeps: anything outside 5–120 min it would change silently, so the screen says so instead. */
const PREP_MIN = 5;
const PREP_MAX = 120;
const minutesOf = (raw: string) => (raw.trim() === '' ? null : Number(raw));
type Result = { channel: string; brandName: string; locationCode: string; result: { ok: boolean; status: string; message: string } };

// These controls keep the existing local/saved-state targets, independent of provider evidence displayed to the operator.
function storeControlState(store: ChannelStore) {
  return (store.meta?.platformStatus as PlatformStatus | undefined)?.state ?? (store.online ? 'online' : 'paused');
}

export function StoresView() {
  const { t, loc } = useI18n();
  const product = useProduct();
  const { locations, can, locName } = useViewer();
  const { scope, site, setSite } = usePulse();
  const toast = useToast();
  const [stores, setStores] = useState<ChannelStore[] | null>(null);
  const [prep, setPrep] = useState<Record<string, PrepSetting>>({});
  const [cc, setCc] = useState<CommandCenter | null>(null);
  const [failed, setFailed] = useState(false);
  const [pauseFor, setPauseFor] = useState<{ ids: string[]; label: string; channel?: string } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  /** Prep writes finished on this screen: a refresh that overlapped one may hold the older copy, so its prep part is skipped. */
  const prepWrites = useRef(0);
  const ccQuery = scope.length ? `?locations=${scope.join(',')}` : '';
  const load = useCallback(async () => {
    const writes = prepWrites.current;
    const [s, p, c] = await Promise.all([
      api<{ stores: ChannelStore[] }>('/api/foodhub/stores').catch(() => null),
      api<{ prep: Record<string, PrepSetting> }>('/api/foodhub/prep').catch(() => null),
      // Brand list: the store grid (every brand of the kitchen, connected or not) and today's numbers per brand.
      api<CommandCenter>(`/api/foodhub/command${ccQuery}`).catch(() => null),
    ]);
    setFailed(!s);
    if (s) setStores(s.stores);
    if (p && writes === prepWrites.current) setPrep(p.prep);
    if (c) setCc(c);
  }, [ccQuery]);
  useEffect(() => { load(); const i = setInterval(load, 30_000); return () => clearInterval(i); }, [load]);
  useRefreshOn(load);

  const shownLocs = locations.filter((l) => !scope.length || scope.includes(l.code));
  /** The platform picked in the header: the bulk buttons and the brand list act on that platform only. */
  const platform = site.channel ? channelName(site.channel) : null;

  async function setOnline(ids: string[], online: boolean, minutes = 0, reason?: string) {
    setBusy(ids.join(','));
    try {
      const r = await api<{ results: Result[] }>('/api/foodhub/stores/status', { method: 'POST', json: { storeIds: ids, online, minutes, reason } });
      const feedback = storeStatusFeedback(t, r.results, Math.max(0, ids.length - r.results.length), online);
      toast[feedback.kind](feedback.title, feedback.detail);
      setPauseFor(null);
      await load(); refreshEverything();
    } catch (e) { if (!(e instanceof ApiError && e.status === 499)) toast.error(e instanceof Error ? e.message : String(e)); }
    finally { setBusy(null); }
  }

  /**
   * Every prep write of this screen (autosave of each row, busy mode) goes one at a time: the server rewrites all the
   * locations' settings together, so two rows saving at once (⌘S, network back) could undo one another, and two manager
   * PIN requests at once would leave one waiting forever. The answer is the server's copy for that location.
   */
  const prepQueue = useRef<Promise<unknown>>(Promise.resolve());
  const sendPrep = useCallback((json: PrepPatch) => {
    const sent = prepQueue.current.then(() => api<{ prep: PrepSetting }>('/api/foodhub/prep', { method: 'POST', json }));
    prepQueue.current = sent.catch(() => undefined);
    return sent.then((r) => { prepWrites.current += 1; setPrep((all) => ({ ...all, [json.locationCode]: r.prep })); refreshEverything(); return r.prep; });
  }, []);

  /** Busy mode stays an explicit button: it changes the time the kitchen and the platforms work with right now. */
  async function setBusyMode(code: string, isBusy: boolean) {
    try {
      const prep = await sendPrep({ locationCode: code, isBusy });
      const min = isBusy ? prep.busy : prep.normal;
      toast.success(isBusy ? t('Mode occupé activé', 'Busy mode on') : t('Mode occupé arrêté', 'Busy mode off'), t(`Préparation : ${min} min`, `Prep time: ${min} min`));
    } catch (e) { if (!(e instanceof ApiError && e.status === 499)) toast.error(e instanceof Error ? e.message : String(e)); }
  }

  const pauseButtons = (list: ChannelStore[], label: string) => {
    if (!list.length || !can('stores:toggle')) return null;
    const online = list.filter((s) => pendingSkipStatus(s)?.online ?? (storeControlState(s) === 'online'));
    // Phone: the two buttons share one row under the title (never a 90 px title column beside two full-width buttons).
    return <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap sm:items-center">
      <Button variant="outline" className="w-full sm:w-auto" onClick={() => setPauseFor({ ids: online.map((s) => s.id), label, channel: site.channel })} icon={<Pause className="size-4" />} disabled={!online.length}><span className="sm:hidden">{t('Pause', 'Pause')}</span><span className="hidden sm:inline">{platform ? t(`Tout mettre en pause sur ${platform}`, `Pause all on ${platform}`) : t('Tout mettre en pause', 'Pause all')}</span></Button>
      <Hint id="stores.resume"><Button variant="outline" className="w-full sm:w-auto" loading={busy === list.map((s) => s.id).join(',')} onClick={() => setOnline(list.map((s) => s.id), true)} icon={<Play className="size-4" />}><span className="sm:hidden">{t('Rouvrir', 'Resume')}</span><span className="hidden sm:inline">{platform ? t(`Tout rouvrir sur ${platform}`, `Resume all on ${platform}`) : t('Tout rouvrir', 'Resume all')}</span></Button></Hint>
    </div>;
  };
  /** A card's header: title block, then its buttons (stacked on a phone, side by side from 640 px). */
  const cardHead = 'flex flex-col gap-3 border-b border-line px-5 py-4 sm:flex-row sm:flex-wrap sm:items-center';

  /** One platform store: its state and its Pause / Resume button. */
  const storeRow = (s: ChannelStore, showBrand: boolean) => {
    const controlState = storeControlState(s);
    const status = storeStatusEvidence(s);
    const pause = storePauseDeadline(s, status);
    // A queued manual Skip request decides the next action; the badge says it is not confirmed yet.
    const pending = skipStatusRequestText(t, s);
    const canPause = pendingSkipStatus(s)?.online ?? (controlState === 'online');
    return (
      <div key={s.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-5 py-3">
        <div className="w-48 min-w-0">{showBrand && <div className="truncate text-body font-bold">{s.brandName}</div>}<PlatformTag channel={s.channel} className={showBrand ? 'text-small font-medium text-ink-3' : 'text-body font-bold'} /></div>
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
          <StoreStatus status={status} details />
          {pending && <Badge tone="wait">{pending}</Badge>}
          {pause && <span className="text-small text-ink-3">{pause.source === 'provider' ? t('Pause indiquée jusqu’à', 'Pause reported until') : t('Fin de pause enregistrée', 'Saved pause end')} {timeOf(pause.at, loc, true)}</span>}
          {!s.autoAccept && <Badge tone="neutral">{t('acceptation manuelle', 'manual accept')}</Badge>}
        </div>
        {can('stores:toggle') && (canPause
          ? <Button variant="outline" onClick={() => setPauseFor({ ids: [s.id], label: `${s.brandName} · ${channelName(s.channel)}`, channel: s.channel })} icon={<Pause className="size-4" />}>{t('Pause', 'Pause')}</Button>
          : controlState !== 'deactivated' && <Hint id="stores.resume"><Button variant="go" loading={busy === s.id} onClick={() => setOnline([s.id], true)} icon={<Play className="size-4" />}>{t('Rouvrir', 'Resume')}</Button></Hint>)}
      </div>
    );
  };

  const loading = !stores && !failed;
  return (
    <div>
      <PageHeader title={t('Restaurants', 'Restaurants')} tabs={<StoresTabs className="mb-0" />}
        subtitle={t('Chaque cuisine et ses marques. Touchez une marque pour la mettre en pause, la rouvrir ou changer son temps de préparation, sur toutes les plateformes d’un coup.', 'Each kitchen and its brands. Tap a brand to pause it, resume it or change its prep time, on every platform at once.')} />
      {platform && (
        <div className="mb-4 flex flex-wrap items-center gap-x-2 gap-y-1 text-body text-ink-2">{t(`${platform} seulement : les pauses et réouvertures de cette page ne touchent que ${platform}.`, `${platform} only: pauses and resumes on this page only reach ${platform}.`)}<span aria-hidden>·</span><button type="button" onClick={() => setSite({ channel: undefined })} className="min-h-11 font-semibold text-brand hover:underline">{t('Voir toutes les plateformes', 'See every platform')}</button></div>
      )}
      {failed && !stores && <Banner tone="stop" className="mb-5">{t('Impossible de lire vos magasins pour l’instant. Vérifiez la connexion : on réessaie toutes les 30 secondes.', 'Cannot read your stores right now. Check the connection: it retries every 30 seconds.')}</Banner>}
      {stores && stores.length === 0 && !(cc?.matrix.length) && (
        <Card><EmptyState icon={<StoreIcon className="size-6" />} title={t('Aucun magasin branché', 'No store connected yet')} body={t('Branchez vos magasins Uber Eats, DoorDash, Skip et TGTG pour les contrôler d’ici.', 'Connect your Uber Eats, DoorDash, Skip and TGTG stores to control them from here.')} action={can('stores:map') ? <ButtonLink href="/stores/mapping" variant="brand">{t('Brancher un magasin', 'Connect a store')}</ButtonLink> : undefined} /></Card>
      )}

      {site.brand ? (
        // One brand on its own: its platforms in each kitchen of the scope.
        <div className="space-y-5">
          <button type="button" onClick={() => setSite({ kitchen: site.kitchen, brand: null })} className="-mt-1 flex h-10 items-center gap-1.5 rounded-lg px-2 text-body font-semibold text-brand hover:bg-brand-soft">
            <ArrowLeft className="size-4" />{site.kitchen ? t(`Toutes les marques de ${shortLoc(locName(site.kitchen))}`, `All ${shortLoc(locName(site.kitchen))} brands`) : t('Tous les restaurants', 'All restaurants')}
          </button>
          {shownLocs.map((l) => {
            const list = storesOfLocation(stores ?? [], l.code, site).sort((a, b) => a.channel.localeCompare(b.channel));
            const sold = (cc?.matrix ?? []).some((r) => r.locationCode === l.code && r.brandName === site.brand && (!site.channel || ((r.cells as Record<string, { state: string } | undefined>)[site.channel]?.state ?? 'missing') !== 'missing'));
            if (!loading && !list.length && !sold) return null;
            const statuses = list.map((s) => storeStatusEvidence(s).state);
            const online = statuses.filter((state) => state === 'online').length;
            const unverified = statuses.filter((state) => state === 'unknown').length;
            const statusSummary = [
              online ? t(`${countFr(online, 'magasin')} en ligne au dernier relevé`, `${countEn(online, 'store')} last reported online`) : null,
              unverified ? t(`${unverified} à vérifier`, `${unverified} unverified`) : null,
            ].filter(Boolean).join(' · ');
            return (
              <Card key={l.code}>
                <div className={cardHead}>
                  <div className="flex min-w-0 flex-1 items-center gap-3"><BrandMark name={site.brand!} size="lg" />
                  <div className="min-w-0 flex-1"><h2 className="text-heading text-ink">{site.brand}</h2><div className="text-small text-ink-3">{shortLoc(l.name)} · {l.address}{statusSummary && ` · ${statusSummary}`}</div></div></div>
                  {pauseButtons(list, `${site.brand} · ${shortLoc(l.name)}`)}
                </div>
                {loading ? <div className="space-y-2 p-5"><Skeleton className="h-12" /><Skeleton className="h-12" /></div>
                  : list.length === 0 ? <EmptyState icon={<StoreIcon className="size-6" />} title={t('Pas encore branchée ici', 'Not connected here yet')} body={t(`Cette marque est vendue dans cette cuisine, mais aucun de ses magasins n’est relié à ${product.name}. Reliez-les pour les contrôler d’ici.`, `This brand is sold in this kitchen, but none of its stores is linked to ${product.name} yet. Link them to control them from here.`)} action={can('stores:map') ? <ButtonLink href="/stores/mapping" variant="brand">{t('Relier un magasin', 'Link a store')}</ButtonLink> : undefined} />
                    : <div className="divide-y divide-line">{list.map((s) => storeRow(s, false))}</div>}
              </Card>
            );
          })}
        </div>
      ) : (
        // Each kitchen: its prep time and all its brands in one list; one tap opens a brand.
        <div className="space-y-5">
          {shownLocs.map((l) => {
            const list = storesOfLocation(stores ?? [], l.code, site);
            const p: PrepSetting = Object.assign({ normal: 15, busy: 25, isBusy: false }, prep[l.code]);
            if (loading) return <Card key={l.code} aria-busy><div className="space-y-2 p-5"><Skeleton className="h-6 w-48" /><Skeleton className="h-4 w-72" /></div><div className="space-y-2 border-t border-line p-5">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-14" />)}</div></Card>;
            const rows = cc ? brandRows(cc.matrix, cc.byBrandLocation, site.channel ? { kitchen: l.code, brand: null, channel: site.channel } : { kitchen: l.code, brand: null }) : [];
            const open = rows.filter((r) => r.state === 'open').length;
            const needsReview = rows.some((r) => r.state === 'unverified' || r.state === 'archived');
            const statusSummary = [
              open ? t(`${countFr(open, 'marque')} en ligne au dernier relevé`, `${countEn(open, 'brand')} last reported online`) : null,
              needsReview ? t('Statuts à vérifier', 'Statuses unverified') : null,
            ].filter(Boolean).join(' · ');
            return (
              <Card key={l.code}>
                <div className={cardHead}>
                  <div className="min-w-0 flex-1"><h2 className="text-heading text-ink">{shortLoc(l.name)}</h2><div className="text-small text-ink-3">{l.address}{statusSummary && ` · ${statusSummary}`}</div></div>
                  {pauseButtons(list, shortLoc(l.name))}
                </div>
                <PrepRow code={l.code} p={p} editable={can('stores:toggle')} send={sendPrep} onBusyMode={setBusyMode} />
                {!cc ? <div className="space-y-2 p-5">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-14" />)}</div>
                  : <BrandList rows={rows} onOpen={(r) => setSite({ kitchen: r.locationCode, brand: r.brandName })}
                    empty={<EmptyState compact icon={<StoreIcon />} title={t('Aucune marque branchée dans cette cuisine', 'No brand connected at this kitchen')} action={can('stores:map') ? <ButtonLink href="/stores/mapping" variant="outline">{t('Relier un magasin', 'Link a store')}</ButtonLink> : undefined} />} />}
                {cc && rows.length > 0 && <div className="border-t border-line px-5 py-2.5"><PlatformLegend /></div>}
              </Card>
            );
          })}
        </div>
      )}
      {pauseFor && <PauseDialog label={pauseFor.label} count={pauseFor.ids.length} channel={pauseFor.channel} busy={busy !== null} onClose={() => setPauseFor(null)} onPause={(m, r) => setOnline(pauseFor.ids, false, m, r)} />}
    </div>
  );
}

/**
 * One location's prep times. They save by themselves, row by row (no Save button): kept on this tablet at once,
 * sent 1.2 s after the last change, retried if the network drops; the row's chip says where it is. Busy mode stays
 * an explicit button.
 */
function PrepRow({ code, p, editable, send, onBusyMode }: { code: string; p: PrepSetting; editable: boolean; send: (json: PrepPatch) => Promise<PrepSetting>; onBusyMode: (code: string, isBusy: boolean) => Promise<void> }) {
  const { t } = useI18n();
  const { viewer } = useViewer();
  const [times, setTimes] = useState<PrepTimes | null>(null);
  const [switching, setSwitching] = useState(false);

  const validate = useCallback((v: PrepTimes) => {
    const ok = (n: number | null) => n !== null && Number.isInteger(n) && n >= PREP_MIN && n <= PREP_MAX;
    return [
      ...(ok(v.normal) ? [] : [t(`Normal : entre ${PREP_MIN} et ${PREP_MAX} min`, `Normal: ${PREP_MIN} to ${PREP_MAX} min`)]),
      ...(ok(v.busy) ? [] : [t(`Occupé : entre ${PREP_MIN} et ${PREP_MAX} min`, `Busy: ${PREP_MIN} to ${PREP_MAX} min`)]),
      ...(ok(v.normal) && ok(v.busy) && Number(v.busy) < Number(v.normal) ? [t('Occupé : au moins le temps normal', 'Busy: at least the normal time')] : []),
    ];
  }, [t]);
  const autosave = useAutosave<PrepTimes>({
    formKey: `stores-prep:${code}`, user: viewer.username, value: times, enabled: editable, validate,
    // Same call and payload as the old Save button.
    save: async (v) => {
      const prep = await send({ locationCode: code, normal: v.normal, busy: v.busy });
      return { normal: prep.normal, busy: prep.busy };
    },
    onRestore: (d) => setTimes(d),
    onSaved: (v) => setTimes(v),
  });
  // ↶ ↷ on the row's chip. The ⌘Z key stays off: several rows share this screen and one key would undo them all.
  const undo = useUndo<PrepTimes>(times, (v) => setTimes(v), { enabled: false });
  const { markLoaded } = autosave;
  const resetUndo = undo.reset;

  // First load, then every time the server copy changes (another tablet, the 30-s refresh) while the row still shows
  // the previous server copy and nothing is being sent: that copy becomes the saved starting point. What is being
  // typed here is never replaced.
  const editing = autosave.dirty || autosave.status === 'saving';
  const live = useRef({ times, editing });
  const lastServer = useRef<PrepTimes | null>(null);
  const [rebased, setRebased] = useState(0);
  useEffect(() => { live.current = { times, editing }; });
  useEffect(() => {
    const server: PrepTimes = { normal: p.normal, busy: p.busy };
    const cur = live.current;
    const before = lastServer.current;
    lastServer.current = server;
    if (cur.times !== null && (sameValue(cur.times, server) || cur.editing || !sameValue(cur.times, before))) return;
    setTimes(server); markLoaded(server); setRebased((n) => n + 1);
  }, [p.normal, p.busy, markLoaded]);
  // The undo history starts again from the server copy (in the render that shows it, so it is not an undo step).
  useEffect(() => { resetUndo(); }, [rebased, resetUndo]);

  const shown: PrepTimes = times ?? { normal: p.normal, busy: p.busy };
  const editMinutes = (k: keyof PrepTimes, raw: string) => setTimes((cur) => ({ ...(cur ?? shown), [k]: minutesOf(raw) }));

  async function toggleBusy() {
    setSwitching(true);
    try {
      // Busy mode works with the saved minutes: send what was just typed first, and wait for a save already on its way
      // (two writes at once on the server would undo one another). Never blocks busy mode during a rush.
      if (autosave.status === 'dirty' || autosave.status === 'saving') await autosave.saveNow();
      await onBusyMode(code, !p.isBusy);
    } finally { setSwitching(false); }
  }

  const field = 'h-11 w-20 text-center text-base';
  return (
    <div className="border-b border-line bg-raised px-5 py-3 text-body">
      <div className="flex flex-wrap items-center gap-3">
        <span className="font-semibold text-ink-2">{t('Préparation', 'Prep time')}</span>
        <Hint id="stores.prep"><div className="flex flex-wrap items-center gap-3">
          <label className="flex items-center gap-1.5 text-ink-3">{t('normal', 'normal')}<Input type="number" inputMode="numeric" min={PREP_MIN} max={PREP_MAX} step={1} className={field} value={shown.normal ?? ''} disabled={!editable} onChange={(e) => editMinutes('normal', e.target.value)} />min</label>
          <label className="flex items-center gap-1.5 text-ink-3">{t('occupé', 'busy')}<Input type="number" inputMode="numeric" min={PREP_MIN} max={PREP_MAX} step={1} className={field} value={shown.busy ?? ''} disabled={!editable} onChange={(e) => editMinutes('busy', e.target.value)} />min</label>
        </div></Hint>
        {editable && <SaveChip autosave={autosave} undo={undo} />}
        <span className="flex-1" />
        {editable && <Hint id="stores.busy"><Button variant={p.isBusy ? 'danger' : 'outline'} loading={switching} onClick={toggleBusy} icon={p.isBusy ? <Flame className="size-4" /> : <Snowflake className="size-4" />}>{p.isBusy ? t(`Mode occupé (${p.busy} min) — arrêter`, `Busy (${p.busy} min) — stop`) : t('Activer le mode occupé', 'Turn on busy mode')}</Button></Hint>}
      </div>
      {editable && autosave.draftRestored && <DraftRestoredBanner className="mb-0 mt-3" onDiscard={autosave.discardDraft} />}
    </div>
  );
}

function PauseDialog({ label, count, channel, busy, onClose, onPause }: { label: string; count: number; channel?: string; busy: boolean; onClose: () => void; onPause: (minutes: number, reason: string) => void }) {
  const { t } = useI18n();
  const [minutes, setMinutes] = useState(30);
  const [reason, setReason] = useState('busy');
  const reasons = useMemo(() => [
    { value: 'busy', label: t('Trop occupé', 'Too busy'), text: 'Kitchen too busy' },
    { value: 'stock', label: t('Rupture', 'Out of stock'), text: 'Out of stock' },
    { value: 'tech', label: t('Problème technique', 'Technical issue'), text: 'Technical issue' },
    { value: 'closed', label: t('Fermeture', 'Closing'), text: 'Closed' },
  ], [t]);
  return (
    <Modal title={channel ? t(`Pause sur ${channelName(channel)}`, `Pause on ${channelName(channel)}`) : t('Mettre en pause', 'Pause')} subtitle={`${label} · ${channel ? t(`${countFr(count, 'magasin')} sur ${channelName(channel)} seulement`, `${countEn(count, 'store')} on ${channelName(channel)} only`) : t(`${countFr(count, 'magasin')} sur toutes les plateformes`, `${countEn(count, 'store')} on every platform`)}`} onClose={onClose}
      footer={<><Button variant="ghost" size="lg" onClick={onClose}>{t('Retour', 'Back')}</Button><Button variant="danger" size="lg" loading={busy} onClick={() => onPause(minutes, reasons.find((r) => r.value === reason)?.text ?? '')} icon={<Pause className="size-5" />}>{minutes ? t(`Pause ${minutes >= 60 ? `${minutes / 60} h` : `${minutes} min`}`, `Pause ${minutes >= 60 ? `${minutes / 60} h` : `${minutes} min`}`) : t('Pause jusqu’à réouverture', 'Pause until resumed')}</Button></>}>
      <div className="space-y-5">
        <div><div className="mb-2 text-small font-semibold text-ink-2">{t('Combien de temps ?', 'How long?')}</div><Chips size="lg" value={minutes} onChange={setMinutes} options={[{ value: 15, label: '15 min' }, { value: 30, label: '30 min' }, { value: 60, label: '1 h' }, { value: 120, label: '2 h' }, { value: 0, label: t('Jusqu’à réouverture', 'Until resumed') }]} /></div>
        <div><div className="mb-2 text-small font-semibold text-ink-2">{t('Pourquoi ?', 'Why?')}</div><Chips value={reason} onChange={setReason} options={reasons.map((r) => ({ value: r.value, label: r.label }))} /></div>
        <p className="text-small text-ink-3">{t('Chaque minute en pause = des ventes perdues. Une pause minutée enregistre une reprise prévue. Un gérant peut devoir approuver.', 'Every minute paused is lost sales. A timed pause schedules a resume attempt. A manager may need to approve.')}</p>
      </div>
    </Modal>
  );
}
