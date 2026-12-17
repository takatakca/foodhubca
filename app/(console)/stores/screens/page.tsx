'use client';

import { useCallback, useEffect, useEffectEvent, useId, useRef, useState, type CSSProperties, type DragEvent, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import {
  Bell, BellOff, Columns2, ExternalLink, Expand, GripVertical, LayoutGrid, LogIn, Maximize2, MonitorPlay, Move, Pencil, Plus, RefreshCw,
  Download, List, Minus, Receipt, RotateCcw, Save, Search, Share2, ShieldAlert, Shrink, Smartphone, Square, Trash2, Wand2, X, Zap,
} from 'lucide-react';
import { Badge, StatusDot } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Banner, Card, EmptyState, PageHeader } from '@/components/ui/card';
import { Field, Input, Select } from '@/components/ui/form';
import { Modal } from '@/components/ui/overlay';
import { useToast } from '@/components/ui/toast';
import { shortLoc, useViewer } from '@/components/shell/viewer';
import { usePulse } from '@/components/live/pulse';
import { RelayFrame } from '@/components/live/relay-frame';
import { relayView } from '@/lib/ui/relay-view';
import { StoresTabs } from '../stores-tabs';
import { ago, api, ApiError } from '@/lib/ui/api';
import { useI18n } from '@/lib/i18n/client';
import { cn } from '@/lib/ui/cn';
import { playSound, unlockAudio } from '@/lib/ui/sound';
import { ringDecision, screenCountLabel, wallCountLabel, type RingMemory } from '@/lib/ui/screens-ring';
import { orderViewInstruction, webScreenIssue, type WebScreenReading } from '@/lib/foodhub/screens-reading';
import { captureExplanation, captureLabel, captureLastText, captureTone, type ScreenCapture } from '@/lib/ui/screens-capture';
import { initialScreenObservation, observeScreens, screenAssignmentKey } from '@/lib/ui/screens-observation';
import { missingScreenCounts, nextScreenNumber } from '@/lib/ui/screens-setup';
import { resetVisibleScreenTiles, revealScreenScope, screenInScope, screenWallState } from '@/lib/ui/screens-scope';
import {
  addTile, BOARD, changeTile, clampPage, clampTile, defaultCustom, DEFAULT_WALL, gridShape, moveId, orderIds, pageCount, pageOf, pageSlice, parseWall,
  removeTile, type CustomTile, type GridView, type WallState, type WallView,
} from '@/lib/ui/screens-layout';

// Stores → Platform screens: the screens wall. Every Uber Eats, DoorDash and Skip order screen of every franchise runs on
// the screen relay host (deploy/screens/), wired and always on, and shows here: 1, 2, 4, 8, 12 or 16 at a time, as tabs,
// or on a custom board where each screen is dragged and resized. The owner signs in once, inside each screen: Food Hub
// never asks for or keeps a platform password. Status comes from the relay agent's heartbeat; the Watchtower rings when
// a screen goes down or orders wait. "Ring on this device" makes one device at the counter ring for all of them.
// Plan: docs/ORDER_SCREENS_RESCUE.md. The layout is saved on each device.

type Platform = 'ubereats' | 'doordash' | 'skip' | 'other';
type Status = 'online' | 'login_required' | 'error' | 'offline' | 'never' | 'unverified' | 'window_uncertain' | 'orders_unverified' | 'binding_unverified';
type Screen = WebScreenReading & {
  id: string; name: string; platform: Platform; locationCode: string; viewUrl: string; createdBy: string; createdAt: string;
  lastSeenAt?: string | null; pageTitle?: string | null; pageHost?: string | null; titleCount?: number | null; autoReloads?: number | null;
  command?: { kind: 'reload' | 'open' | 'login-fill'; url?: string; at: string; by: string } | null; status: Status;
  bindingRevision?: string | null; bindingConfirmationId?: string | null; bindingConfirmedAt?: string | null;
  app?: string | null; waitingSince?: string | null; storeIds?: string[]; protectedStoreIds?: string[];
  /** Automatic capture for this screen: on or off, and the last order it entered. Absent when Food Hub could not read it. */
  capture?: ScreenCapture;
};
type ScreenDialogState = { kind: 'edit' | 'enter' | 'remove' | 'binding'; screen: Screen } | { kind: 'setup' | 'new' | 'changed' } | null;
type OrderPath = { platform: Platform; mode: 'via_clover' | 'direct' | 'none'; cloverReady: boolean; lastOrderAt: string | null };
type ScreenSnapshot = { screens: Screen[]; agentConfigured: boolean; orderPaths?: OrderPath[] };
type Form = { name: string; platform: Platform; locationCode: string; viewUrl: string; storeIds: string };
type T = (fr: string, en: string) => string;

const RING_KEY = 'takatak.screens.ring.v1';
const WALL_KEY = 'takatak.screens.wall.v1';
const PLATFORMS: Array<{ value: Platform; label: string }> = [
  { value: 'doordash', label: 'DoorDash' }, { value: 'ubereats', label: 'Uber Eats' }, { value: 'skip', label: 'SkipTheDishes' }, { value: 'other', label: 'Autre / Other' },
];
const platformLabel = (p: Platform) => PLATFORMS.find((x) => x.value === p)?.label ?? p;
const PLATFORM_DOT: Record<Platform, string> = { doordash: 'bg-[#eb1700]', ubereats: 'bg-[#06c167]', skip: 'bg-[#f36d00]', other: 'bg-ink-3' };

function useNarrow() {
  const [narrow, setNarrow] = useState(false);
  useEffect(() => {
    const q = window.matchMedia('(max-width: 767px)');
    const on = () => setNarrow(q.matches);
    on();
    q.addEventListener('change', on);
    return () => q.removeEventListener('change', on);
  }, []);
  return narrow;
}

function WindowsAccountDownload() {
  const { t } = useI18n();
  const [download, setDownload] = useState<{ url: string | null } | 'loading' | 'error' | null>(null);
  async function load() {
    setDownload('loading');
    try { setDownload(await api<{ url: string | null }>('/api/foodhub/screens/windows-accounts', { reloadOnUnauthorized: false })); }
    catch { setDownload('error'); }
  }
  return <details className="mb-3 rounded-lg border border-line px-4 py-2 text-sm text-ink"
    onToggle={e => { if (e.currentTarget.open && (download === null || download === 'error')) void load(); }}>
    <summary className="cursor-pointer py-1 font-semibold">{t('Connecter mes comptes sur un PC Windows', 'Sign in to my restaurant accounts on Windows')}</summary>
    <p className="my-2 text-ink-2">{t('Extrayez le ZIP et ouvrez FoodHub-Comptes.exe.', 'Extract the ZIP and open FoodHub-Comptes.exe.')}</p>
    <p className="my-2 text-ink-2">{t('Sur le PC des tablettes, choisissez « Retrouver mes écrans du relais », puis sélectionnez le restaurant et la plateforme. Sur un nouveau poste, ajoutez un profil local par compte et connectez-vous sur le site officiel de la plateforme.', 'On the tablet PC, choose “Retrouver mes écrans du relais” to find existing screens, then select the restaurant and platform. On a new PC, add a local profile for each account and sign in on the platform’s official site.')}</p>
    {download === 'error' ? <Button size="sm" variant="outline" onClick={load}>{t('Réessayer le téléchargement', 'Check the download again')}</Button>
      : download && typeof download === 'object' && download.url ? <a href={download.url} className="inline-flex items-center gap-2 py-2 font-semibold text-brand underline underline-offset-4"><Download className="size-4" aria-hidden="true" />{t('Télécharger FoodHub-Comptes pour Windows (ZIP)', 'Download FoodHub-Comptes for Windows (ZIP)')}</a>
      : <p className="my-2 text-ink-2" role="status">{download && typeof download === 'object' ? t('La version Windows pour les restaurants attend sa publication.', 'The Windows release for restaurants is awaiting publication.') : t('Recherche de la version publiée…', 'Looking up the published version…')}</p>}
  </details>;
}

export default function PlatformScreensPage() {
  const { t, lang: selectedLang } = useI18n();
  const lang = selectedLang === 'es' ? 'fr' : selectedLang;
  const { can, locations, locName } = useViewer();
  const { site, setSite } = usePulse();
  const toast = useToast();
  const narrow = useNarrow();
  const [observation, setObservation] = useState(initialScreenObservation<ScreenSnapshot>);
  const reader = useRef<ReturnType<typeof observeScreens<ScreenSnapshot>> | null>(null);
  const current = observation.state === 'current';
  const loaded = observation.data !== null;
  const screens = observation.data?.screens ?? [];
  const paths = current ? observation.data?.orderPaths ?? [] : [];
  const [dialog, setDialog] = useState<ScreenDialogState>(null);
  const [outage, setOutage] = useState(0);
  const [ring, setRing] = useState(false);
  const [wall, setWall] = useState<WallState>(DEFAULT_WALL);
  const [arrange, setArrange] = useState(false);
  const [full, setFull] = useState(false);
  const wallRef = useRef<HTMLDivElement>(null);
  const [areaH, setAreaH] = useState<number | null>(null);
  const memory = useRef<RingMemory>({});
  const ringRef = useRef(false);
  const restored = useRef(false);
  const manage = current && can('stores:map');
  const canAct = current && can('orders:act');

  // This device's choices: ringing, view, order, custom board.
  // A device with no layout of its own starts from the layout shared with every device (if one was shared).
  useEffect(() => {
    let local: string | null = null;
    try {
      ringRef.current = localStorage.getItem(RING_KEY) === '1';
      setRing(ringRef.current);
      local = localStorage.getItem(WALL_KEY);
    } catch { /* private mode: defaults */ }
    if (local) setWall(parseWall(local));
    else api<{ wall: WallState | null }>('/api/foodhub/screens/layout').then((d) => { if (d.wall) setWall(parseWall(JSON.stringify(d.wall))); }).catch(() => undefined);
    restored.current = true;
  }, []);
  useEffect(() => {
    if (!restored.current) return;
    try { localStorage.setItem(WALL_KEY, JSON.stringify(wall)); } catch { /* private mode */ }
  }, [wall]);

  const load = useCallback(() => reader.current?.refresh(), []);
  const poll = useCallback(() => {
    if (navigator.onLine === false) reader.current?.offline();
    else void load();
  }, [load]);
  useEffect(() => {
    const observer = observeScreens(
      (signal) => api<ScreenSnapshot>('/api/foodhub/screens', { signal, reloadOnUnauthorized: false }),
      (next) => {
        setObservation(next);
        if (next.state === 'current' && next.data) {
          const latest = next.data.screens;
          setDialog((open) => {
            if (!open || !('screen' in open)) return open;
            const now = latest.find((s) => s.id === open.screen.id);
            return now && screenAssignmentKey(now) === screenAssignmentKey(open.screen) ? open : { kind: 'changed' };
          });
          const decision = ringDecision(latest, memory.current);
          memory.current = decision.memory;
          if (ringRef.current && decision.tone) playSound(decision.tone);
        } else {
          memory.current = {};
          if (next.state === 'stale') setOutage((n) => n + 1);
          else setDialog(null);
        }
      },
    );
    reader.current = observer;
    const resume = () => { if (document.visibilityState === 'visible') poll(); };
    poll();
    window.addEventListener('offline', observer.offline);
    window.addEventListener('online', load);
    document.addEventListener('visibilitychange', resume);
    return () => {
      window.removeEventListener('offline', observer.offline);
      window.removeEventListener('online', load);
      document.removeEventListener('visibilitychange', resume);
      observer.dispose();
      reader.current = null;
    };
  }, [load, poll]);
  useEffect(() => {
    const interval = setInterval(poll, ring ? 10_000 : 15_000);
    return () => clearInterval(interval);
  }, [poll, ring]);

  // The wall stays awake while it rings (a sleeping screen is a tablet that is off).
  useEffect(() => {
    if (!ring) return;
    let lock: { release: () => Promise<void> } | null = null;
    const wake = async () => {
      try { if (document.visibilityState === 'visible' && 'wakeLock' in navigator) lock = await (navigator as unknown as { wakeLock: { request: (t: string) => Promise<{ release: () => Promise<void> }> } }).wakeLock.request('screen'); } catch { /* not allowed */ }
    };
    wake();
    document.addEventListener('visibilitychange', wake);
    return () => { document.removeEventListener('visibilitychange', wake); lock?.release().catch(() => undefined); };
  }, [ring]);

  // The wall takes the whole window under its toolbar: it scrolls into view when the view changes, and full screen
  // hides the console altogether.
  useEffect(() => {
    const fit = () => setAreaH(Math.max(480, window.innerHeight - 128)); // the console's top bar (64) + the wall's toolbar
    fit();
    window.addEventListener('resize', fit);
    return () => window.removeEventListener('resize', fit);
  }, []);
  useEffect(() => {
    const on = () => setFull(Boolean(wallRef.current && document.fullscreenElement === wallRef.current));
    document.addEventListener('fullscreenchange', on);
    return () => document.removeEventListener('fullscreenchange', on);
  }, []);

  function toggleRing() {
    const next = !ring;
    if (next) { unlockAudio(); if (current) playSound('soft'); }
    ringRef.current = next;
    setRing(next);
    try { localStorage.setItem(RING_KEY, next ? '1' : '0'); } catch { /* private mode */ }
  }
  async function shareLayout() {
    if (!canWrite()) return;
    try {
      await api('/api/foodhub/screens/layout', { method: 'PUT', body: JSON.stringify({ wall }) });
      toast.success(t('Disposition partagée', 'Layout shared'), t('Les appareils sans disposition à eux partent de celle-ci ; les autres peuvent la reprendre.', 'Devices without a layout of their own start from it; the others can take it.'));
    } catch (e) { fail(e); }
  }
  async function useSharedLayout() {
    try {
      const d = await api<{ wall: WallState | null }>('/api/foodhub/screens/layout');
      if (d.wall) { setWall(parseWall(JSON.stringify(d.wall))); toast.success(t('Disposition partagée reprise', 'Shared layout applied')); }
      else toast.error(t('Aucune disposition partagée pour l’instant.', 'No shared layout yet.'));
    } catch (e) { fail(e); }
  }
  function toggleFull() {
    if (document.fullscreenElement) document.exitFullscreen().catch(() => undefined);
    else wallRef.current?.requestFullscreen?.().catch(() => undefined);
  }

  const fail = (e: unknown) => { if (!(e instanceof ApiError && e.status === 499)) toast.error(e instanceof Error ? e.message : String(e)); };
  async function command(s: Screen, action: 'reload' | 'open' | 'login-fill') {
    if (!canWrite(s)) return;
    try {
      await api(`/api/foodhub/screens/${s.id}`, { method: 'POST', body: JSON.stringify({ action }) });
      toast.success(action === 'reload' ? t('Rechargement demandé', 'Reload asked') : action === 'login-fill' ? t('Connexion demandée', 'Sign-in asked') : t('Page de connexion demandée', 'Sign-in page asked'), t('Le serveur relais s’en occupe dans 20 s au plus.', 'The relay host does it within 20 s.'));
      await load();
    } catch (e) { fail(e); }
  }
  async function changePlatform(s: Screen, platform: Platform) {
    if (!canWrite(s)) return;
    try {
      await api(`/api/foodhub/screens/${s.id}`, { method: 'PATCH', body: JSON.stringify({ platform }) });
      toast.success(t('Canal changé', 'Channel changed'), `${s.name} → ${platformLabel(platform)}. ${t('L’écran ouvre la page de connexion.', 'The screen opens the sign-in page.')}`);
      await load();
    } catch (e) { fail(e); }
  }
  function canWrite(target?: Screen) {
    const snapshot = reader.current?.currentData();
    if (!snapshot) return false;
    if (!target) return true;
    const now = snapshot.screens.find((s) => s.id === target.id);
    return !!now && screenAssignmentKey(now) === screenAssignmentKey(target);
  }
  async function doRemove(s: Screen) {
    if (!canWrite(s)) return;
    setDialog(null);
    try { await api(`/api/foodhub/screens/${s.id}`, { method: 'DELETE' }); toast.success(t('Écran retiré', 'Screen removed'), s.name); await load(); }
    catch (e) { fail(e); }
  }

  // Numbered screens (s01, s02…) in their number order, then the others by name; the owner's own order wins.
  const natural = screens.slice().sort((a, b) => {
    const sa = /^s\d{2}$/.test(a.id), sb = /^s\d{2}$/.test(b.id);
    return sa !== sb ? (sa ? -1 : 1) : sa ? a.id.localeCompare(b.id) : a.name.localeCompare(b.name);
  });
  const order = orderIds(natural.map((s) => s.id), wall.order);
  const byId = new Map(screens.map((s) => {
    const status: Status = !current ? 'unverified' : s.bindingConfirmationId ? 'binding_unverified' : webScreenIssue(s, s.status) ?? s.status;
    return [s.id, status === s.status ? s : { ...s, status, titleCount: null }];
  }));
  const allOrdered = order.map((id) => byId.get(id)).filter((s): s is Screen => !!s);
  const { visible: ordered, ring: waitingNow } = screenWallState(allOrdered, site, {});
  const visibleOrder = ordered.map((s) => s.id);
  const down = screens.filter((s) => !s.bindingConfirmationId && s.status !== 'binding_unverified' && s.status !== 'online' && s.status !== 'never').length;

  // A phone shows one screen at a time (with pages) or the tabs.
  const view: WallView = narrow && wall.view !== '1' && wall.view !== 'tabs' && wall.view !== 'list' ? '1' : wall.view;
  function setView(view: WallView) {
    setArrange(false);
    setWall((w) => ({ ...w, view, page: 0, custom: view === 'custom' && !w.custom.length ? defaultCustom(visibleOrder) : w.custom }));
    if (!document.fullscreenElement) wallRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
  const reorder = (from: string, to: string) => setWall((w) => ({ ...w, order: moveId(order, from, to) }));
  const focus = (id: string) => { setArrange(false); setWall((w) => ({ ...w, view: 'tabs', tab: id })); };
  /** Show a screen where the owner is: its page in a grid view, its tab, or big when it is not on the custom board. */
  const reveal = (id: string) => {
    const screen = byId.get(id);
    if (!screen) return;
    if (!screenInScope(screen, site)) {
      setSite(revealScreenScope(screen));
      focus(id);
      wallRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      return;
    }
    const per = Number(view);
    if (Number.isFinite(per) && per > 0) setWall((w) => ({ ...w, page: pageOf(visibleOrder, id, per) }));
    else if (view === 'tabs' || !wall.custom.some((x) => x.id === id)) focus(id);
    wallRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };
  const unreadableCounts = allOrdered.filter((s) => s.mode === 'android' && s.status === 'online' && s.titleCount == null);
  const waitingScreens = allOrdered.filter((s) => s.status === 'online' && (s.titleCount ?? 0) > 0);

  const reviewBinding = (screen: Screen) => setDialog({ kind: 'binding', screen });
  const tileProps = (s: Screen) => ({
    s, lang, loc: shortLoc(locName(s.locationCode)), manage, canAct,
    onReload: () => command(s, 'reload'), onOpen: () => command(s, 'open'), onLoginFill: () => command(s, 'login-fill'), onPlatform: (p: Platform) => changePlatform(s, p),
    onReview: () => reviewBinding(s), onFocus: () => focus(s.id), onEdit: () => setDialog({ kind: 'edit', screen: s }), onRemove: () => setDialog({ kind: 'remove', screen: s }), onEnter: () => setDialog({ kind: 'enter', screen: s }),
  });

  const pageTitle = t('Écrans des plateformes', 'Platform screens');
  const lastRead = observation.readAt === null ? null : new Date(observation.readAt);
  if (observation.state === 'expired' || observation.state === 'forbidden') {
    return <div>
      <PageHeader title={pageTitle} />
      <Banner tone="stop">
        {observation.state === 'expired'
          ? t('Votre session Food Hub a expiré.', 'Your Food Hub session has expired.')
          : t('Votre compte n’a plus accès à ces écrans.', 'Your account does not have access to these screens.')}
      </Banner>
      {observation.state === 'expired'
        ? <a className="mt-3 inline-block font-semibold text-brand underline" href="/stores/screens">{t('Reprendre la connexion', 'Sign in again')}</a>
        : <Button variant="outline" className="mt-3" onClick={load}>{t('Réessayer', 'Try again')}</Button>}
    </div>;
  }

  return (
    <div>
      <PageHeader title={pageTitle}
        subtitle={loaded && screens.length > 0 ? undefined : t('Consultez les écrans DoorDash, Uber Eats et Skip de vos cuisines. Ouvrez un écran pour vous connecter auprès de la plateforme.', 'View the DoorDash, Uber Eats and Skip screens for your kitchens. Open a screen to sign in with the platform.')}
        right={<div className="flex flex-wrap gap-2">
          <Button variant={ring ? 'primary' : 'outline'} onClick={toggleRing} icon={ring ? <Bell className="size-4" /> : <BellOff className="size-4" />}>
            {ring ? t('Sonne sur cet appareil', 'Rings on this device') : t('Sonner sur cet appareil', 'Ring on this device')}
          </Button>
          {manage && <Button variant="outline" onClick={() => setDialog({ kind: 'setup' })} icon={<Wand2 className="size-4" />}>{t('Préparer les écrans', 'Set up screens')}</Button>}
          {manage && <Button onClick={() => setDialog({ kind: 'new' })} icon={<Plus className="size-4" />}>{t('Ajouter un écran', 'Add a screen')}</Button>}
        </div>} />
      <StoresTabs />
      {can('stores:map') && <WindowsAccountDownload />}
      {can('stores:map') && (
        <details className="mb-3 rounded-lg border border-line px-4 py-2 text-sm text-ink">
          <summary className="cursor-pointer py-1 font-semibold">{t('Retrouver le relais Windows', 'Find the Windows relay')}</summary>
          <p className="my-2 text-ink-2">
            {t('Sur le PC Windows qui servait aux commandes, téléchargez le ZIP et extrayez son contenu.', 'On the Windows PC used for orders, download and extract the ZIP.')}
          </p>
          <ol className="ml-5 list-decimal space-y-1 text-ink-2">
            <li>{t('Double-cliquez sur ', 'Double-click ')}<code>Find-Screens.cmd</code>{t(' pour retrouver le dossier du relais.', ' to find the relay folder.')}</li>
            <li>{t('Pour vérifier quels écrans fonctionnent sur ce PC, lancez ', 'To check which screens are running on this PC, run ')}<code>Check-Screens.cmd</code>{t('. Le relevé est enregistré sur le PC.', '. The report is saved on the PC.')}</li>
          </ol>
          <a className="inline-flex items-center gap-2 py-2 font-semibold text-brand underline underline-offset-4" href="/api/foodhub/screens/windows-locator" download>
            <Download className="size-4" aria-hidden="true" />{t('Télécharger le diagnostic du relais (ZIP)', 'Download the relay diagnostic tools (ZIP)')}
          </a>
        </details>
      )}
      {current && !observation.data?.agentConfigured && manage && (
        <Banner tone="warn" className="mb-3 [overflow-wrap:anywhere]">{t('Le serveur relais n’est pas encore branché : réglez FOODHUB_SCREENS_AGENT_TOKEN (24 caractères ou plus) sur Food Hub et sur le serveur relais. Guide : docs/PLATFORM_SCREENS.md.', 'The relay host is not connected yet: set FOODHUB_SCREENS_AGENT_TOKEN (24+ characters) on Food Hub and on the relay host. Guide: docs/PLATFORM_SCREENS.md.')}</Banner>
      )}
      {waitingNow.waiting > 0 && (
        <Banner tone="warn" className={cn('mb-3 text-base', ring && 'animate-pulse')}>
          <strong>{wallCountLabel(waitingNow, t)}</strong> —{' '}
          {waitingScreens.map((s, i) => (
            <span key={s.id}>{i > 0 && ' · '}<button type="button" className="font-semibold underline underline-offset-2" onClick={() => reveal(s.id)}>{s.name} ({screenCountLabel(s.titleCount ?? 0, s.mode, t)})</button></span>
          ))}. {t('Ouvrez l’écran indiqué pour vérifier les commandes dans la plateforme.', 'Open the indicated screen to check orders in the platform.')}
        </Banner>
      )}
      {unreadableCounts.length > 0 && (
        <Banner tone="warn" className="mb-3">
          <strong>{t('Notifications illisibles.', 'Notification count unavailable.')}</strong>{' '}
          {t('Vérifiez les commandes dans l’appli sur ', 'Check orders in the app on ')}
          {unreadableCounts.map((s, i) => (
            <span key={s.id}>{i > 0 && ', '}<button type="button" className="font-semibold underline underline-offset-2" onClick={() => reveal(s.id)}>{s.name}</button></span>
          ))}.
        </Banner>
      )}
      {current && down > 0 && <Banner tone="stop" className="mb-3">{t(`${down} écran(s) à vérifier : hors ligne, déconnecté(s) ou planté(s). Rechargez, ou reconnectez-vous dans l’écran.`, `${down} screen(s) need attention: offline, signed out or crashed. Reload, or sign in again inside the screen.`)}</Banner>}
      {paths.length > 0 && <OrderPathsStrip paths={paths} t={t} lang={lang} />}
      {loaded && screens.length > 0 && (
        <p className="mb-3 text-sm text-ink-2" role="status">
          {current
            ? t(`${ordered.length} écran(s) affiché(s) sur ${screens.length}.`, `${ordered.length} of ${screens.length} screens shown.`)
            : t(`${ordered.length} écran(s) affiché(s) sur les ${screens.length} de la dernière lecture.`, `${ordered.length} of the ${screens.length} screens from the last read are shown.`)}{' '}
          {current && t('La sonnerie surveille tous vos écrans, même ceux des autres plateformes. Un compte peut couvrir plusieurs marques.', 'Ringing monitors all your screens, including other platforms. One account can cover several brands.')}
        </p>
      )}

      <div ref={wallRef} data-dialog-host className={cn('flex scroll-mt-[72px] flex-col gap-2', full && 'h-full overflow-y-auto bg-canvas p-2')}>
        {observation.state === 'stale' && (
          <Banner tone="warn">
            <div className="flex flex-col items-start gap-3 sm:flex-row sm:justify-between">
              <div className="min-w-0">
                <strong className="block">{t('Connexion à Food Hub interrompue.', 'Connection to Food Hub interrupted.')}</strong>
                <p className="mt-1">{t('Vérifiez les commandes directement dans les écrans des plateformes. Les compteurs reviendront quand le mur se reconnectera.', 'Check orders directly in the platform screens. Counts will return when the wall reconnects.')}</p>
                {!lastRead && <p className="mt-1">{t('Aucune lecture reçue depuis l’ouverture du mur.', 'No readings received since the wall opened.')}</p>}
              </div>
              <Button size="sm" variant="outline" className="shrink-0" onClick={load} icon={<RefreshCw className="size-3.5" />}>{t('Réessayer', 'Try again')}</Button>
            </div>
          </Banner>
        )}
        {lastRead && <p className="text-xs text-ink-2">{t('Dernière lecture de Food Hub', 'Last read from Food Hub')} · <time dateTime={lastRead.toISOString()}>{lastRead.toLocaleString(lang === 'fr' ? 'fr-CA' : 'en-CA', { dateStyle: 'short', timeStyle: 'medium' })}</time></p>}
        {observation.state === 'loading' && <p role="status" className="text-sm text-ink-2">{t('Lecture des écrans…', 'Loading screens…')}</p>}
        <WallToolbar t={t} wall={{ ...wall, view }} count={ordered.length} narrow={narrow} full={full} arrange={arrange} ring={ring}
          onView={setView} onPage={(page) => setWall((w) => ({ ...w, page }))} onFull={toggleFull} onArrange={() => setArrange((a) => !a)} onRing={toggleRing}
          onResetCustom={() => setWall((w) => ({ ...w, custom: resetVisibleScreenTiles(w.custom, visibleOrder) }))}
          unplaced={wall.view === 'custom' ? ordered.filter((s) => !wall.custom.some((x) => x.id === s.id)) : []}
          onPlace={(id) => setWall((w) => ({ ...w, custom: addTile(w.custom, id) }))}
          onShare={manage ? shareLayout : undefined} onUseShared={useSharedLayout} />
        {!current && screens.length === 0 ? null : current && screens.length === 0 ? (
          <Card><EmptyState icon={<MonitorPlay className="size-6" />} title={t('Aucun écran', 'No screen')}
            body={t('« Préparer les écrans » crée d’un coup les écrans numérotés (ex. 18 DoorDash, 18 Uber Eats, 18 Skip), chacun prêt à se connecter. Le serveur relais : docs/PLATFORM_SCREENS.md.', '“Set up screens” creates the numbered screens in one go (e.g. 18 DoorDash, 18 Uber Eats, 18 Skip), each ready to sign in. The relay host: docs/PLATFORM_SCREENS.md.')}
            action={manage ? <Button onClick={() => setDialog({ kind: 'setup' })} icon={<Wand2 className="size-4" />}>{t('Préparer les écrans', 'Set up screens')}</Button> : undefined} /></Card>
        ) : loaded && ordered.length === 0 ? (
          <Card><EmptyState icon={<MonitorPlay className="size-6" />} title={t('Aucun écran dans cette vue', 'No screens in this view')}
            body={t('Choisissez une autre plateforme ou succursale pour afficher ses écrans.', 'Choose another platform or location to show its screens.')}
            action={<Button variant="outline" onClick={() => setSite({ kitchen: null, brand: null, channel: undefined })}>{t('Voir tous les écrans', 'Show all screens')}</Button>} /></Card>
        ) : (
          <div className={cn('min-h-0', full && 'flex-1')} style={narrow || full ? undefined : { height: areaH ? `${areaH}px` : 'max(480px, calc(100vh - 290px))' }}>
            {view === 'list' ? (
              <ListWall screens={ordered} locations={locations} manage={manage} canAct={canAct} t={t} lang={lang}
                canWrite={canWrite} onSaved={load} onFocus={focus} onCommand={command} onReview={reviewBinding} />
            ) : view === 'tabs' ? (
              <TabsWall screens={ordered} active={wall.tab} t={t} onTab={(id) => setWall((w) => ({ ...w, tab: id }))} onMove={reorder} tile={tileProps} />
            ) : view === 'custom' ? (
              <CustomWall screens={ordered} tiles={wall.custom} arrange={arrange} t={t} tile={tileProps}
                onTiles={(custom) => setWall((w) => ({ ...w, custom }))} />
            ) : (
              <GridWall screens={ordered} view={Number(view) as GridView} page={wall.page} narrow={narrow} onMove={reorder} tile={tileProps} />
            )}
          </div>
        )}
      </div>

      {(dialog?.kind === 'edit' || dialog?.kind === 'new') && <ScreenDialog screen={dialog.kind === 'edit' ? dialog.screen : null} locations={locations}
        paused={!current} canWrite={canWrite} onClose={() => setDialog(null)}
        onDone={async (name) => { setDialog(null); toast.success(t('Écran enregistré', 'Screen saved'), name); await load(); }} />}
      {dialog?.kind === 'setup' && <SetupDialog locations={locations} existing={screens} nextSlot={nextScreenNumber(screens)}
        paused={!current} canWrite={canWrite} onClose={() => setDialog(null)}
        onDone={async (n) => { setDialog(null); toast.success(t('Écrans prêts', 'Screens ready'), t(`${n} écran(s) créé(s), chacun ouvre sa page de connexion.`, `${n} screen(s) created, each opens its sign-in page.`)); await load(); }} />}
      {dialog?.kind === 'binding' && (
        <BindingDialog screen={dialog.screen} location={locName(dialog.screen.locationCode)} paused={!manage} canWrite={canWrite}
          onClose={() => setDialog(null)} onConfirmed={() => {
            setDialog(null);
            toast.success(t('Restaurant confirmé', 'Restaurant confirmed'), t('En attente du prochain signal de la tablette.', 'Waiting for the next tablet reading.'));
            void load();
          }} onChanged={() => {
            reader.current?.offline();
            setDialog({ kind: 'changed' });
            void load();
          }} />
      )}
      {dialog?.kind === 'enter' && <EntryDialog screen={dialog.screen} paused={!current} canWrite={canWrite} outage={outage}
        onChanged={() => { setDialog({ kind: 'changed' }); void load(); }} onClose={() => setDialog(null)}
        onDone={(title, body) => { setDialog(null); toast.success(title, body); }} />}
      {dialog?.kind === 'remove' && (
        <Modal size="sm" title={t('Retirer cet écran ?', 'Remove this screen?')} onClose={() => setDialog(null)}
          footer={<><Button variant="ghost" size="lg" onClick={() => setDialog(null)}>{t('Annuler', 'Cancel')}</Button><Button variant="danger" size="lg" disabled={!current} onClick={() => doRemove(dialog.screen)}>{t('Retirer', 'Remove')}</Button></>}>
          {!current && <DraftPaused />}
          <p className="text-sm text-ink-2"><strong className="text-ink">{dialog.screen.name}</strong> · {platformLabel(dialog.screen.platform)}. {t('Il disparaît de Food Hub et la surveillance ne le suit plus. L’écran continue de tourner sur le serveur relais.', 'It leaves Food Hub and the watchtower stops following it. The screen keeps running on the relay host.')}</p>
        </Modal>
      )}
      {dialog?.kind === 'changed' && (
        <Modal size="sm" title={t('Affectation de l’écran modifiée', 'Screen assignment changed')} onClose={() => setDialog(null)}
          footer={<Button onClick={() => setDialog(null)}>{t('Fermer', 'Close')}</Button>}>
          <p>{t('Cet écran ou son magasin a été retiré ou réaffecté. Fermez cette fenêtre et choisissez l’écran actuel avant de recommencer.', 'This screen or its store was removed or reassigned. Close this window and choose the current screen before starting again.')}</p>
        </Modal>
      )}
    </div>
  );
}

// ---- How each platform's orders reach Clover (a screen carries orders only where automatic capture is on) ----

function OrderPathsStrip({ paths, t, lang }: { paths: OrderPath[]; t: T; lang: 'fr' | 'en' }) {
  const text = (p: OrderPath) => p.mode === 'via_clover' ? t('commandes → Clover par le lien de la plateforme', 'orders → Clover through the platform’s link')
    : p.mode === 'direct' ? (p.cloverReady ? t('commandes → Food Hub → Clover', 'orders → Food Hub → Clover') : t('commandes → Food Hub (Clover pas branché)', 'orders → Food Hub (Clover not connected)'))
    : t('écran seulement : le ticket sort de la tablette ou de l’imprimante', 'screen only: the ticket comes from the tablet or printer');
  return (
    <ul role="list" aria-label={t('Parcours des commandes par plateforme', 'Order routing by platform')} className="mb-3 flex flex-col gap-2 text-xs sm:flex-row sm:flex-wrap">
      {paths.map((p) => {
        const ok = p.mode === 'via_clover' || (p.mode === 'direct' && p.cloverReady);
        return (
          <li key={p.platform} className={cn('flex min-w-0 max-w-full items-start gap-1.5 rounded-md border px-2.5 py-1 sm:rounded-full', ok ? 'border-go/30 bg-go-soft text-go-2' : 'border-wait/30 bg-wait-soft text-wait-2')}
            title={p.lastOrderAt ? `${t('Dernière commande', 'Last order')} ${ago(p.lastOrderAt, lang)}` : undefined}>
            <span aria-hidden="true" className={cn('mt-1 size-2 shrink-0 rounded-full', PLATFORM_DOT[p.platform])} />
            <span className="min-w-0 [overflow-wrap:anywhere]">
              <strong>{platformLabel(p.platform)}</strong> {text(p)}
              {p.lastOrderAt && <span className="opacity-75"> · {ago(p.lastOrderAt, lang)}</span>}
            </span>
          </li>
        );
      })}
    </ul>
  );
}

// ---- Toolbar: views, pages, arrange, full screen ----

function WallToolbar({ t, wall, count, narrow, full, arrange, ring, unplaced, onView, onPage, onFull, onArrange, onRing, onResetCustom, onPlace, onShare, onUseShared }: {
  t: T; wall: WallState; count: number; narrow: boolean; full: boolean; arrange: boolean; ring: boolean; unplaced: Screen[];
  onView: (v: WallView) => void; onPage: (p: number) => void; onFull: () => void; onArrange: () => void; onRing: () => void; onResetCustom: () => void; onPlace: (id: string) => void;
  onShare?: () => void; onUseShared: () => void;
}) {
  const per = wall.view === 'tabs' || wall.view === 'custom' || wall.view === 'list' ? null : Number(wall.view);
  const pages = per ? pageCount(count, per) : 1;
  const page = per ? clampPage(wall.page, count, per) : 0;
  const views: Array<{ v: WallView; label: ReactNode; title: string }> = [
    { v: '1', label: <Square className="size-3.5" />, title: t('1 écran', '1 screen') },
    { v: '2', label: <Columns2 className="size-3.5" />, title: t('2 écrans', '2 screens') },
    ...(['4', '8', '12', '16', '20', '24'] as const).map((v) => ({ v, label: v, title: t(`${v} écrans`, `${v} screens`) })),
    { v: 'tabs', label: t('Onglets', 'Tabs'), title: t('Un grand écran, les autres en onglets', 'One big screen, the others as tabs') },
    { v: 'custom', label: <><LayoutGrid className="size-3.5" />{t('Personnalisé', 'Custom')}</>, title: t('Placez et redimensionnez chaque écran', 'Place and resize each screen') },
    { v: 'list', label: <><List className="size-3.5" />{t('Liste', 'List')}</>, title: t('Tous les écrans en liste : nommer, canal, succursale, magasins', 'Every screen as a list: name, channel, location, stores') },
  ];
  return (
    <div className="flex flex-wrap items-center gap-2">
      <div role="radiogroup" aria-label={t('Affichage', 'View')} className="inline-flex flex-wrap rounded-md border border-line bg-surface p-0.5">
        {views.filter((x) => !narrow || x.v === '1' || x.v === 'tabs' || x.v === 'list').map((x) => (
          <button key={x.v} type="button" role="radio" aria-checked={wall.view === x.v} title={x.title} onClick={() => onView(x.v)}
            className={cn('inline-flex h-8 min-w-8 items-center justify-center gap-1 rounded-sm px-2 text-xs font-bold', wall.view === x.v ? 'bg-ink text-canvas' : 'text-ink-2 hover:bg-sunken')}>
            {x.label}
          </button>
        ))}
      </div>
      {per && pages > 1 && (
        <div className="inline-flex items-center gap-1 text-xs font-semibold text-ink-2">
          <Button size="sm" variant="outline" disabled={page === 0} onClick={() => onPage(page - 1)}>‹</Button>
          {t('Page', 'Page')} {page + 1} / {pages}
          <Button size="sm" variant="outline" disabled={page >= pages - 1} onClick={() => onPage(page + 1)}>›</Button>
        </div>
      )}
      {wall.view === 'custom' && !narrow && (
        <>
          <Button size="sm" variant={arrange ? 'primary' : 'outline'} onClick={onArrange} icon={<Move className="size-3.5" />}>{arrange ? t('Terminer', 'Done') : t('Arranger', 'Arrange')}</Button>
          {arrange && <Button size="sm" variant="ghost" onClick={onResetCustom} icon={<RotateCcw className="size-3.5" />}>{t('Grille égale', 'Even grid')}</Button>}
          {arrange && unplaced.map((s) => (
            <Button key={s.id} size="xs" variant="soft" onClick={() => onPlace(s.id)} icon={<Plus className="size-3" />}>{s.name}</Button>
          ))}
        </>
      )}
      <span className="ml-auto inline-flex flex-wrap gap-1">
        {!narrow && onShare && <Button size="sm" variant="ghost" onClick={onShare} icon={<Share2 className="size-3.5" />} title={t('Cette disposition devient celle de tous les appareils sans disposition à eux', 'This layout becomes the one of every device without its own')}>{t('Partager la disposition', 'Share layout')}</Button>}
        {!narrow && <Button size="sm" variant="ghost" onClick={onUseShared} icon={<Download className="size-3.5" />} title={t('Reprendre la disposition partagée sur cet appareil', 'Use the shared layout on this device')}>{t('Disposition partagée', 'Shared layout')}</Button>}
        {full && <Button size="sm" variant={ring ? 'primary' : 'outline'} onClick={onRing} icon={ring ? <Bell className="size-3.5" /> : <BellOff className="size-3.5" />}>{ring ? t('Sonne', 'Ringing') : t('Muet', 'Muted')}</Button>}
        {!narrow && <Button size="sm" variant="outline" onClick={onFull} icon={full ? <Shrink className="size-3.5" /> : <Expand className="size-3.5" />}>{full ? t('Quitter le plein écran', 'Exit full screen') : t('Plein écran', 'Full screen')}</Button>}
      </span>
    </div>
  );
}

// ---- The three walls ----

type TileFor = (s: Screen) => Omit<TileProps, 'compact' | 'header'>;

function dragHandlers(id: string, onMove: (from: string, to: string) => void) {
  return {
    draggable: true,
    onDragStart: (e: DragEvent) => { e.dataTransfer.setData('text/x-screen', id); e.dataTransfer.effectAllowed = 'move'; },
    onDragOver: (e: DragEvent) => { if (e.dataTransfer.types.includes('text/x-screen')) { e.preventDefault(); e.dataTransfer.dropEffect = 'move'; } },
    onDrop: (e: DragEvent) => { const from = e.dataTransfer.getData('text/x-screen'); if (from) { e.preventDefault(); onMove(from, id); } },
  };
}

function GridWall({ screens, view, page, narrow, onMove, tile }: { screens: Screen[]; view: GridView; page: number; narrow: boolean; onMove: (from: string, to: string) => void; tile: TileFor }) {
  const { cols, rows } = gridShape(view);
  const visible = pageSlice(screens, view, page);
  const style: CSSProperties | undefined = narrow ? undefined : { gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`, gridTemplateRows: `repeat(${rows}, minmax(0, 1fr))` };
  return (
    <div className={cn('grid gap-2', narrow ? 'grid-cols-1' : 'h-full')} style={style}>
      {visible.map((s) => (
        <div key={s.id} className={cn('min-h-0 min-w-0', narrow && 'h-[70vh]')}>
          <ScreenTile {...tile(s)} compact={view >= 8} header={dragHandlers(s.id, onMove)} />
        </div>
      ))}
    </div>
  );
}

function TabsWall({ screens, active, t, onTab, onMove, tile }: { screens: Screen[]; active: string | null; t: T; onTab: (id: string) => void; onMove: (from: string, to: string) => void; tile: TileFor }) {
  const descriptionPrefix = useId();
  const current = screens.find((s) => s.id === active) ?? screens[0];
  return (
    <div className="flex h-full flex-col gap-2">
      <div role="tablist" aria-label={t('Écrans', 'Screens')} className="flex gap-1 overflow-x-auto pb-1">
        {screens.map((s) => {
          const on = s.id === current?.id;
          const { lang, loc } = tile(s);
          const descriptionId = `${descriptionPrefix}-${s.id}`;
          return (
            <button key={s.id} type="button" role="tab" aria-selected={on} aria-describedby={descriptionId} onClick={() => onTab(s.id)} {...dragHandlers(s.id, onMove)}
              className={cn('inline-flex shrink-0 items-center gap-1.5 rounded-md border px-3 py-1.5 text-xs font-bold', on ? 'border-ink bg-ink text-canvas' : 'border-line bg-surface text-ink-2 hover:bg-sunken')}>
              <span className={cn('size-2 rounded-full', PLATFORM_DOT[s.platform])} />
              {s.name}
              <StatusDot tone={statusTone(s.status)} />
              {(s.titleCount ?? 0) > 0 && s.status === 'online' && <Badge tone="wait"><span aria-hidden>{s.titleCount}</span><span className="sr-only">{screenCountLabel(s.titleCount ?? 0, s.mode, t)}</span></Badge>}
              <span id={descriptionId} hidden>{screenDescription(statusText(s, t, lang), configuredKitchenText(loc, t))}</span>
            </button>
          );
        })}
      </div>
      <div className="min-h-0 flex-1">{current && <ScreenTile {...tile(current)} compact={false} />}</div>
    </div>
  );
}

function CustomWall({ screens, tiles: saved, arrange, t, tile, onTiles }: { screens: Screen[]; tiles: CustomTile[]; arrange: boolean; t: T; tile: TileFor; onTiles: (tiles: CustomTile[]) => void }) {
  const board = useRef<HTMLDivElement>(null);
  const drag = useRef<{ id: string; mode: 'move' | 'resize'; x: number; y: number; base: CustomTile } | null>(null);
  const [live, setLive] = useState<CustomTile | null>(null);
  const byId = new Map(screens.map((s) => [s.id, s]));
  const tiles = saved.filter((x) => byId.has(x.id));

  function start(e: ReactPointerEvent, base: CustomTile, mode: 'move' | 'resize') {
    if (!arrange || e.button !== 0) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { id: base.id, mode, x: e.clientX, y: e.clientY, base };
    setLive(base);
  }
  function move(e: ReactPointerEvent) {
    const d = drag.current;
    const el = board.current;
    if (!d || !el) return;
    const cw = el.clientWidth / BOARD;
    const ch = el.clientHeight / BOARD;
    const dx = Math.round((e.clientX - d.x) / cw);
    const dy = Math.round((e.clientY - d.y) / ch);
    setLive(clampTile(d.mode === 'move' ? { ...d.base, x: d.base.x + dx, y: d.base.y + dy } : { ...d.base, w: d.base.w + dx, h: d.base.h + dy }));
  }
  function end() {
    const d = drag.current;
    drag.current = null;
    if (d && live) onTiles(changeTile(saved, d.id, { dx: live.x - d.base.x, dy: live.y - d.base.y, dw: live.w - d.base.w, dh: live.h - d.base.h }));
    setLive(null);
  }
  /** Arrow keys move the focused tile when arranging; Shift + arrows resize it. */
  function key(e: ReactKeyboardEvent, id: string) {
    const step: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
    const s = step[e.key];
    if (!arrange || !s) return;
    e.preventDefault();
    onTiles(changeTile(saved, id, e.shiftKey ? { dw: s[0], dh: s[1] } : { dx: s[0], dy: s[1] }));
  }

  return (
    <div ref={board} className={cn('relative h-full w-full rounded-md', arrange && 'bg-[linear-gradient(to_right,var(--color-line)_1px,transparent_1px),linear-gradient(to_bottom,var(--color-line)_1px,transparent_1px)] bg-[size:calc(100%/12)_calc(100%/12)]')}>
      {tiles.length === 0 && (
        <div className="grid h-full place-items-center text-sm text-ink-3">{t('Touchez « Arranger », puis ajoutez des écrans au tableau.', 'Tap “Arrange”, then add screens to the board.')}</div>
      )}
      {tiles.map((base) => {
        const s = byId.get(base.id)!;
        const p = live && live.id === base.id ? live : base;
        return (
          <div key={base.id} className={cn('absolute p-1', live?.id === base.id && 'z-20')}
            style={{ left: `${(p.x / BOARD) * 100}%`, top: `${(p.y / BOARD) * 100}%`, width: `${(p.w / BOARD) * 100}%`, height: `${(p.h / BOARD) * 100}%` }}>
            <ScreenTile {...tile(s)} compact={p.w <= 3 || p.h <= 3} />
            {arrange && (
              <div tabIndex={0} role="group" aria-label={`${s.name} — ${t('flèches : déplacer, Maj + flèches : redimensionner', 'arrows: move, Shift + arrows: resize')}`}
                onKeyDown={(e) => key(e, base.id)} onPointerDown={(e) => start(e, base, 'move')} onPointerMove={move} onPointerUp={end} onPointerCancel={end}
                className="absolute inset-1 z-10 flex cursor-move items-center justify-center rounded-md border-2 border-dashed border-brand bg-brand/10 outline-none focus-visible:ring-2 focus-visible:ring-brand">
                <span className="inline-flex items-center gap-1 rounded bg-ink px-2 py-1 text-xs font-bold text-canvas"><GripVertical className="size-3.5" />{s.name}</span>
                <button type="button" aria-label={t('Retirer du tableau', 'Take off the board')} onPointerDown={(e) => e.stopPropagation()}
                  onClick={() => onTiles(removeTile(saved, base.id))} className="absolute right-1 top-1 rounded bg-surface p-1 text-ink-2 shadow-card hover:text-stop"><X className="size-3.5" /></button>
                <span aria-hidden onPointerDown={(e) => { e.stopPropagation(); start(e, base, 'resize'); }} onPointerMove={move} onPointerUp={end} onPointerCancel={end}
                  className="absolute bottom-0 right-0 size-5 cursor-se-resize rounded-tl bg-brand" />
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

// ---- List: every screen on one line (54 accounts are named and assigned here, no live view loaded) ----

function ListWall({ screens, locations, manage, canAct, t, lang, canWrite, onSaved, onFocus, onCommand, onReview }: {
  screens: Screen[]; locations: Array<{ code: string; name: string }>; manage: boolean; canAct: boolean; t: T; lang: 'fr' | 'en';
  canWrite: (s: Screen) => boolean; onSaved: () => void; onFocus: (id: string) => void; onReview: (s: Screen) => void; onCommand: (s: Screen, action: 'reload' | 'open' | 'login-fill') => void;
}) {
  const counts = PLATFORMS.map((p) => ({ ...p, n: screens.filter((s) => s.platform === p.value).length })).filter((p) => p.n > 0);
  return (
    <div className="h-full overflow-auto rounded-md border border-line bg-surface">
      <div className="flex flex-wrap gap-2 border-b border-line px-3 py-2 text-xs text-ink-2">
        <strong className="text-ink">{t(`${screens.length} écran(s)`, `${screens.length} screen(s)`)}</strong>
        {counts.map((p) => <span key={p.value} className="inline-flex items-center gap-1"><span className={cn('size-2 rounded-full', PLATFORM_DOT[p.value])} />{p.label} {p.n}</span>)}
        <span className="ml-auto">{t('Un compte par écran : chacun se connecte avec son propre courriel et mot de passe, tapés par vous dans l’écran.', 'One account per screen: each signs in with its own email and password, typed by you inside the screen.')}</span>
      </div>
      <table className="w-full min-w-[1080px] text-sm">
        <thead className="sticky top-0 z-10 bg-sunken text-left text-xs text-ink-3">
          <tr>
            <th className="px-3 py-2">#</th><th className="px-2 py-2">{t('Canal', 'Channel')}</th><th className="px-2 py-2">{t('Nom (restaurant)', 'Name (restaurant)')}</th>
            <th className="px-2 py-2">{t('Succursale', 'Location')}</th><th className="px-2 py-2">{t('Magasins', 'Stores')}</th><th className="px-2 py-2">{t('État', 'Status')}</th><th className="px-2 py-2">{t('Capture automatique', 'Automatic capture')}</th><th className="px-2 py-2" />
          </tr>
        </thead>
        <tbody>
          {screens.map((s) => <ListRow key={screenAssignmentKey(s)} s={s} locations={locations} manage={manage} canAct={canAct} t={t} lang={lang} canWrite={canWrite} onSaved={onSaved} onFocus={onFocus} onCommand={onCommand} onReview={onReview} />)}
        </tbody>
      </table>
    </div>
  );
}

function ListRow({ s, locations, manage, canAct, t, lang, canWrite, onSaved, onFocus, onCommand, onReview }: {
  s: Screen; locations: Array<{ code: string; name: string }>; manage: boolean; canAct: boolean; t: T; lang: 'fr' | 'en';
  canWrite: (s: Screen) => boolean; onSaved: () => void; onFocus: (id: string) => void; onReview: (s: Screen) => void; onCommand: (s: Screen, action: 'reload' | 'open' | 'login-fill') => void;
}) {
  const toast = useToast();
  const initial = { name: s.name, platform: s.platform, locationCode: s.locationCode, storeIds: (s.storeIds ?? []).join(', ') };
  const [f, setF] = useState(initial);
  const [busy, setBusy] = useState(false);
  const dirty = f.name !== initial.name || f.platform !== initial.platform || f.locationCode !== initial.locationCode || f.storeIds !== initial.storeIds;
  const waiting = s.status === 'online' && (s.titleCount ?? 0) > 0 ? s.titleCount ?? 0 : 0;
  async function save() {
    if (!canWrite(s)) return;
    setBusy(true);
    try {
      await api(`/api/foodhub/screens/${s.id}`, { method: 'PATCH', body: JSON.stringify(f) });
      toast.success(t('Écran enregistré', 'Screen saved'), `${s.id} · ${f.name}`);
      onSaved();
    } catch (e) { if (!(e instanceof ApiError && e.status === 499)) toast.error(e instanceof Error ? e.message : String(e)); }
    finally { setBusy(false); }
  }
  return (
    <tr className={cn('border-t border-line align-middle', waiting > 0 && 'bg-wait-soft')}>
      <td className="px-3 py-1.5 font-mono text-xs text-ink-3">{s.id}</td>
      <td className="px-2 py-1.5">
        {manage ? (
          <Select selectSize="sm" aria-label={t('Canal', 'Channel')} value={f.platform} onChange={(e) => setF((x) => ({ ...x, platform: e.target.value as Platform }))} className="h-8 text-xs">
            {PLATFORMS.map((p) => <option key={p.value} value={p.value}>{p.label}</option>)}
          </Select>
        ) : <span className="inline-flex items-center gap-1.5 text-xs font-bold"><span className={cn('size-2 rounded-full', PLATFORM_DOT[s.platform])} />{platformLabel(s.platform)}</span>}
      </td>
      <td className="px-2 py-1.5">{manage ? <Input inputSize="sm" aria-label={t('Nom', 'Name')} value={f.name} maxLength={60} onChange={(e) => setF((x) => ({ ...x, name: e.target.value }))} /> : s.name}</td>
      <td className="px-2 py-1.5">
        {manage ? (
          <Select selectSize="sm" aria-label={t('Succursale', 'Location')} value={f.locationCode} onChange={(e) => setF((x) => ({ ...x, locationCode: e.target.value }))} className="h-8 text-xs">
            {locations.map((l) => <option key={l.code} value={l.code}>{shortLoc(l.name)}</option>)}
          </Select>
        ) : <span className="text-xs">{shortLoc(locations.find((l) => l.code === s.locationCode)?.name ?? s.locationCode)}</span>}
      </td>
      <td className="px-2 py-1.5">
        {manage ? <Input inputSize="sm" aria-label={t('Magasins', 'Stores')} value={f.storeIds} inputMode="numeric" placeholder="28040070" onChange={(e) => setF((x) => ({ ...x, storeIds: e.target.value }))} />
          : <span className="text-xs">{(s.storeIds ?? []).join(', ') || '—'}</span>}
        {(s.protectedStoreIds ?? []).length > 0 && <Badge tone="stop" className="mt-1" icon={<ShieldAlert className="size-3" />}>{t('protégé', 'protected')}</Badge>}
      </td>
      <td className="px-2 py-1.5 whitespace-nowrap text-xs">
        <span className="inline-flex items-center gap-1.5"><StatusDot tone={statusTone(s.status)} />{statusText(s, t, lang)}</span>
        {waiting > 0 && <Badge tone="wait" className="ml-1">{screenCountLabel(waiting, s.mode, t)}</Badge>}
      </td>
      <td className="px-2 py-1.5 text-xs" data-testid="screen-capture">
        {s.capture && s.platform !== 'other' ? (
          <>
            <span className="inline-flex items-center gap-1.5 whitespace-nowrap" title={captureExplanation(s.capture.state, t)}><StatusDot tone={captureTone(s.capture.state)} />{captureLabel(s.capture.state, t)}</span>
            <span className="block text-ink-3">{captureLastText(s.capture.last, t, ago(s.capture.last?.at, lang))}</span>
          </>
        ) : '—'}
      </td>
      <td className="px-2 py-1.5 whitespace-nowrap text-right">
        {manage && s.bindingConfirmationId && <Button size="xs" variant="outline" disabled={dirty} onClick={() => onReview(s)}>{t('Vérifier le restaurant', 'Check restaurant')}</Button>}
        {manage && <Button size="xs" variant={dirty ? 'primary' : 'ghost'} disabled={!dirty} loading={busy} onClick={save} icon={<Save className="size-3.5" />}>{t('Enregistrer', 'Save')}</Button>}
        {canAct && !s.bindingConfirmationId && s.status !== 'binding_unverified' && s.platform !== 'other' && <TileButton label={t('Page de connexion', 'Sign-in page')} onClick={() => onCommand(s, 'open')} disabled={!!s.command}><LogIn className="size-3.5" /></TileButton>}
        <TileButton label={t('Voir l’écran', 'See the screen')} onClick={() => onFocus(s.id)}><Maximize2 className="size-3.5" /></TileButton>
      </td>
    </tr>
  );
}

// ---- One screen ----

function statusTone(s: Status): 'go' | 'neutral' | 'wait' | 'stop' {
  if (s === 'online') return 'go';
  if (s === 'login_required' || s === 'binding_unverified') return 'wait';
  return s === 'offline' || s === 'error' ? 'stop' : 'neutral';
}

function statusText(s: Screen, t: T, lang: 'fr' | 'en') {
  switch (s.status) {
    case 'unverified': return t('État non vérifié', 'Status unverified');
    case 'binding_unverified': return t('Restaurant à vérifier', 'Restaurant needs verification');
    case 'window_uncertain': return t('Fenêtre active à vérifier sur le PC', 'Check the active window on the PC');
    case 'orders_unverified': return `${t('Compteur indisponible.', 'Order count unavailable.')} ${orderViewInstruction(s.platform, t)}`;
    case 'online': return t('Relais en ligne', 'Relay online');
    case 'login_required': return t('Connexion requise', 'Sign-in needed');
    case 'error': return t('Erreur signalée', 'Reported error');
    case 'never': return s.bindingConfirmedAt ? t('Restaurant confirmé · en attente du signal', 'Restaurant confirmed · awaiting signal') : t('En attente du relais', 'Waiting for relay');
    case 'offline': return s.bindingConfirmedAt && !s.lastSeenAt
      ? t('Aucun signal depuis la confirmation', 'No signal since confirmation')
      : `${t('Relais sans signal', 'No relay signal')} · ${ago(s.lastSeenAt, lang)}`;
    default: return t('En attente du relais', 'Waiting for relay');
  }
}

/** Status and kitchen as two sentences; a status that already ends a sentence keeps a single full stop. */
function screenDescription(status: string, kitchen: string) {
  return `${status.replace(/[.\s]+$/, '')}. ${kitchen}`;
}

function configuredKitchenText(loc: string, t: T) {
  return t(`Cuisine configurée (${loc})`, `Configured kitchen (${loc})`);
}

type TileProps = {
  s: Screen; lang: 'fr' | 'en'; loc: string; manage: boolean; canAct: boolean; compact: boolean;
  header?: Record<string, unknown>;
  onReview: () => void; onReload: () => void; onOpen: () => void; onLoginFill: () => void; onPlatform: (p: Platform) => void; onFocus: () => void; onEdit: () => void; onRemove: () => void;
  /** "Enter in Clover": type the order this screen shows → Clover order, paid with the platform tender, printed. */
  onEnter: () => void;
};

function ScreenTile({ s, lang, loc, manage, canAct, compact, header, onReview, onReload, onOpen, onLoginFill, onPlatform, onFocus, onEdit, onRemove, onEnter }: TileProps) {
  const { t } = useI18n();
  const descriptionId = useId();
  const tone = statusTone(s.status);
  const needsBinding = Boolean(s.bindingConfirmationId) || s.status === 'binding_unverified';
  const showReadingNote = s.status === 'window_uncertain' || s.status === 'orders_unverified';
  const status = statusText(s, t, lang);
  const kitchen = configuredKitchenText(loc, t);
  const waiting = s.status === 'online' && (s.titleCount ?? 0) > 0 ? s.titleCount ?? 0 : 0;
  const protectedIds = s.protectedStoreIds ?? [];
  return (
    <section data-screen-id={s.id} aria-label={`${platformLabel(s.platform)} — ${s.name}`} aria-describedby={descriptionId}
      className={cn('flex h-full min-h-0 flex-col overflow-hidden rounded-md border bg-surface shadow-card', waiting > 0 ? 'border-wait ring-2 ring-wait/60' : tone === 'stop' ? 'border-stop/50' : 'border-line')}>
      <span id={descriptionId} hidden>{screenDescription(status, kitchen)}</span>
      <header {...header} onDoubleClick={onFocus} className={cn('flex items-center gap-1.5 border-b border-line', compact ? 'px-1.5 py-1' : 'px-2.5 py-1.5', header && 'cursor-grab active:cursor-grabbing')}>
        <span className={cn('size-2.5 shrink-0 rounded-full', PLATFORM_DOT[s.platform])} aria-hidden />
        {manage && !compact ? (
          <Select selectSize="sm" aria-label={t('Canal', 'Channel')} value={s.platform} onChange={(e) => onPlatform(e.target.value as Platform)} className="h-7 w-auto py-0 text-xs font-bold">
            {PLATFORMS.map((p) => <option key={p.value} value={p.value}>{p.label}</option>)}
          </Select>
        ) : !compact ? <span className="shrink-0 text-xs font-bold text-ink">{platformLabel(s.platform)}</span> : null}
        <span className={cn('min-w-0 truncate font-semibold text-ink', compact ? 'text-xs' : 'text-sm')} title={`${s.name} · ${kitchen}`}>{s.name}</span>
        {waiting > 0 && <Badge tone="wait" className={cn(compact ? '' : 'text-sm')}>{screenCountLabel(waiting, s.mode, t)}</Badge>}
        {s.mode === 'android' && <Badge tone="info" icon={<Smartphone className="size-3" />} title={s.app ?? undefined}>{compact ? '' : 'Android'}</Badge>}
        {compact && s.capture?.state === 'on' && <Badge tone="go" icon={<Zap className="size-3" />} title={`${captureExplanation('on', t)} ${captureLastText(s.capture.last, t, ago(s.capture.last?.at, lang))}`}>{''}</Badge>}
        {protectedIds.length > 0 && <Badge tone="stop" icon={<ShieldAlert className="size-3" />} title={t(`Magasin protégé ${protectedIds.join(', ')} : personne n’agit dessus depuis Food Hub.`, `Protected store ${protectedIds.join(', ')}: nobody acts on it from Food Hub.`)}>{compact ? '' : t('protégé', 'protected')}</Badge>}
        <span className="ml-auto inline-flex shrink-0 items-center gap-1 text-[11px] text-ink-3" title={status}>
          <StatusDot tone={tone} pulse={s.status === 'online'} />{!compact && !showReadingNote && !needsBinding && <span className="max-w-20 truncate sm:max-w-none">{status}</span>}
        </span>
        <span className="inline-flex shrink-0">
          {canAct && !needsBinding && s.platform !== 'other' && (compact
            ? <TileButton label={t('Entrer dans Clover', 'Enter in Clover')} onClick={onEnter}><Receipt className="size-3.5" /></TileButton>
            : <button type="button" onClick={onEnter} onDoubleClick={(e) => e.stopPropagation()} title={t('Taper la commande de cet écran : elle part dans Clover, payée, et s’imprime', 'Type this screen’s order: it goes to Clover, paid, and prints')}
                className="mr-1 inline-flex h-7 items-center gap-1 rounded-sm bg-brand px-2 text-xs font-bold text-white hover:opacity-90"><Receipt className="size-3.5" />Clover</button>)}
          {canAct && !needsBinding && <TileButton label={t('Recharger', 'Reload')} onClick={onReload} disabled={!!s.command}><RefreshCw className="size-3.5" /></TileButton>}
          {canAct && !needsBinding && !compact && s.platform !== 'other' && <TileButton label={t('Page de connexion', 'Sign-in page')} onClick={onOpen} disabled={!!s.command}><LogIn className="size-3.5" /></TileButton>}
          {manage && !needsBinding && !compact && s.platform !== 'other' && <TileButton label={t('Connecter', 'Sign in')} onClick={onLoginFill} disabled={!!s.command}><LogIn className="size-3.5" /></TileButton>}
          <TileButton label={t('Agrandir', 'Make big')} onClick={onFocus}><Maximize2 className="size-3.5" /></TileButton>
          {!needsBinding && <a className="inline-flex size-7 items-center justify-center rounded-sm text-ink-2 hover:bg-sunken" href={s.viewUrl} target="_blank" rel="noopener noreferrer" title={t('Ouvrir seul', 'Open alone')} aria-label={t('Ouvrir seul', 'Open alone')}><ExternalLink className="size-3.5" /></a>}
          {manage && !compact && <TileButton label={t('Modifier', 'Edit')} onClick={onEdit}><Pencil className="size-3.5" /></TileButton>}
          {manage && !compact && <TileButton label={t('Retirer', 'Remove')} onClick={onRemove}><Trash2 className="size-3.5" /></TileButton>}
        </span>
      </header>
      {needsBinding && (
        <div className="flex flex-wrap items-center justify-between gap-x-2 border-b border-line bg-wait-soft px-2 py-1 text-xs text-ink">
          <strong>{statusText(s, t, lang)}</strong>
          {manage && s.bindingConfirmationId && <Button size="xs" variant="outline" onClick={onReview}>{t('Vérifier le restaurant', 'Check restaurant')}</Button>}
        </div>
      )}
      {showReadingNote && <p className="border-b border-line bg-sunken px-2 py-1 text-xs text-ink-2">{statusText(s, t, lang)}</p>}
      {!compact && s.capture && s.platform !== 'other' && (
        <p data-testid="screen-capture" title={captureExplanation(s.capture.state, t)} className="flex flex-wrap items-center gap-x-2 border-b border-line px-2 py-1 text-[11px] text-ink-2">
          <span className="inline-flex items-center gap-1 font-semibold text-ink"><StatusDot tone={captureTone(s.capture.state)} />{captureLabel(s.capture.state, t)}</span>
          <span>{captureLastText(s.capture.last, t, ago(s.capture.last?.at, lang))}</span>
        </p>
      )}
      <div className="relative min-h-0 flex-1 bg-black">
        {/* The relay host's own page (KasmVNC / noVNC). It needs scripts and its own storage, so it is not sandboxed;
            it is a separate origin, so it cannot read Food Hub. */}
        {needsBinding ? (
          <div className="absolute inset-0 grid place-content-center gap-2 bg-sunken px-3 text-center text-xs text-ink-2">
            <ShieldAlert className="mx-auto size-5" aria-hidden />
            {!compact && (manage ? t('Vérifiez le compte de cette tablette pour afficher sa fenêtre.', 'Check the account on this tablet to display its window.') : t('Un responsable doit vérifier le restaurant sur cette tablette.', 'A manager needs to check the restaurant on this tablet.'))}
          </div>
        ) : <RelayFrame key={screenAssignmentKey(s)} title={`${platformLabel(s.platform)} — ${s.name}`} src={s.viewUrl} referrerPolicy="no-referrer" loading="lazy"
          allow="clipboard-read; clipboard-write; fullscreen; autoplay" className="absolute inset-0 h-full w-full" />}
        {(s.status === 'never' || s.status === 'offline') && (
          <div className="pointer-events-none absolute inset-0 grid place-items-center bg-ink/70 p-3 text-center text-xs text-canvas">
            <div><MonitorPlay className="mx-auto mb-1 size-6 opacity-80" />
              <strong>{s.status === 'never' ? (s.bindingConfirmedAt ? statusText(s, t, lang) : t('En attente du serveur relais', 'Waiting for the relay host')) : t('Pas de signal du serveur relais', 'No signal from the relay host')}</strong>
              {!compact && <div className="mt-1 opacity-80">{t(`Écran ${s.id}. Dès que le serveur relais tourne, il s’affiche ici, prêt à se connecter.`, `Screen ${s.id}. As soon as the relay host runs, it shows here, ready to sign in.`)}</div>}
            </div>
          </div>
        )}
        {s.status === 'login_required' && (
          <div className="pointer-events-none absolute inset-x-0 bottom-0 bg-wait px-2 py-1 text-center text-[11px] font-bold text-white">
            {t('Connectez-vous dans cet écran (vous tapez le mot de passe vous-même, une seule fois)', 'Sign in inside this screen (you type the password yourself, once)')}
          </div>
        )}
        {s.status === 'error' && (
          <div className="pointer-events-none absolute inset-x-0 bottom-0 bg-stop px-2 py-1 text-center text-[11px] font-bold text-white">{t('Page plantée — touchez Recharger', 'Page crashed — tap Reload')}</div>
        )}
      </div>
    </section>
  );
}

function BindingDialog({ screen, location, paused, canWrite, onClose, onConfirmed, onChanged }: {
  screen: Screen; location: string; paused: boolean; canWrite: (s: Screen) => boolean;
  onClose: () => void; onConfirmed: () => void; onChanged: () => void;
}) {
  const { t } = useI18n();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function confirm() {
    if (paused || busy) return;
    if (!screen.bindingConfirmationId || !canWrite(screen)) { onChanged(); return; }
    setBusy(true);
    setError('');
    try {
      await api(`/api/foodhub/screens/${screen.id}`, {
        method: 'PATCH', json: { action: 'confirm_binding', bindingConfirmationId: screen.bindingConfirmationId },
        reloadOnUnauthorized: false,
      });
      onConfirmed();
    } catch (e) {
      if (e instanceof ApiError && (e.status === 409 || e.status === 404 || e.status === 403 || e.status === 401)) onChanged();
      else if (!(e instanceof ApiError && e.status === 499)) setError(e instanceof Error ? e.message : String(e));
    } finally { setBusy(false); }
  }
  return (
    <Modal title={t('Vérifier le restaurant', 'Check restaurant')} onClose={onClose} dismissable={!busy}
      footer={<><Button variant="ghost" disabled={busy} onClick={onClose}>{t('Annuler', 'Cancel')}</Button>
        <Button loading={busy} disabled={paused} onClick={confirm}>{t('Confirmer le restaurant affiché', 'Confirm the restaurant shown')}</Button></>}>
      <div className="space-y-3 text-sm text-ink">
        {paused && <DraftPaused />}
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1">
          <dt>{t('Écran', 'Screen')}</dt><dd className="font-semibold">{screen.name} · {platformLabel(screen.platform)}</dd>
          <dt>{t('Cuisine', 'Kitchen')}</dt><dd className="font-semibold">{location}</dd>
          <dt>{t('Magasins affectés', 'Assigned stores')}</dt><dd className="break-words font-semibold">{screen.storeIds?.length ? screen.storeIds.join(', ') : t('Aucun', 'None')}</dd>
        </dl>
        {!paused && <a href={screen.viewUrl} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 items-center gap-2 font-semibold text-brand underline underline-offset-4">
          <ExternalLink className="size-4" aria-hidden />{t('Ouvrir la fenêtre de cette tablette', 'Open this tablet’s window')}
        </a>}
        <p>{t('Dans le portail officiel, vérifiez le nom et l’adresse du restaurant. Confirmez ici quand ils correspondent à la cuisine et aux magasins affichés ci-dessus.', 'In the official portal, check the restaurant name and address. Confirm here when they match the kitchen and stores listed above.')}</p>
        {error && <p role="alert" className="text-stop">{error}</p>}
      </div>
    </Modal>
  );
}

function TileButton({ label, onClick, disabled, children }: { label: string; onClick: () => void; disabled?: boolean; children: ReactNode }) {
  return (
    <button type="button" aria-label={label} title={label} onClick={onClick} disabled={disabled} onDoubleClick={(e) => e.stopPropagation()}
      className="inline-flex size-7 items-center justify-center rounded-sm text-ink-2 hover:bg-sunken hover:text-ink disabled:opacity-40">{children}</button>
  );
}

// ---- Dialogs ----

type DraftAccess = { paused: boolean; canWrite: (target?: Screen) => boolean };

function DraftPaused() {
  const { t } = useI18n();
  return <Banner tone="warn">{t(
    'Connexion à Food Hub interrompue. Votre saisie reste dans cette fenêtre. L’envoi reprendra sur votre demande après la prochaine lecture.',
    'Connection to Food Hub interrupted. Your draft stays in this window. You can submit it after the next successful read.',
  )}</Banner>;
}

const MAX_SLOTS = 99;

function SetupDialog({ locations, existing, nextSlot, paused, canWrite, onClose, onDone }: DraftAccess & { locations: Array<{ code: string; name: string }>; existing: Array<{ platform: string }>; nextSlot: number; onClose: () => void; onDone: (n: number) => void }) {
  const { t } = useI18n();
  const [baseUrl, setBaseUrl] = useState('');
  const [locationCode, setLocation] = useState(locations[0]?.code ?? '');
  // Keep the existing PC's accounts and profile numbers; propose only the missing ones toward 18 per provider.
  const [counts, setCounts] = useState(() => missingScreenCounts(existing));
  const [start, setStart] = useState(nextSlot);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const total = counts.doordash + counts.ubereats + counts.skip;
  const last = start + total - 1;
  const num = (v: string) => Math.max(0, Math.min(MAX_SLOTS, Math.floor(Number(v) || 0)));
  const slot = (n: number) => `s${String(n).padStart(2, '0')}`;
  async function go() {
    if (paused || !canWrite()) return;
    setBusy(true); setErr('');
    try {
      const r = await api<{ created: number; kept: string[] }>('/api/foodhub/screens/setup', { method: 'POST', body: JSON.stringify({ baseUrl, locationCode, counts, start }) });
      onDone(r.created);
    } catch (e) { if (!(e instanceof ApiError && e.status === 499)) setErr(e instanceof Error ? e.message : String(e)); }
    finally { setBusy(false); }
  }
  return (
    <Modal title={t('Préparer les écrans', 'Set up screens')} onClose={onClose}
      footer={<><Button variant="ghost" size="lg" onClick={onClose}>{t('Annuler', 'Cancel')}</Button><Button size="lg" loading={busy} disabled={paused || !total || last > MAX_SLOTS} onClick={go}>{t(`Créer ${total} écran(s)`, `Create ${total} screen(s)`)}</Button></>}>
      <div className="space-y-3">
        {paused && <DraftPaused />}
        {err && <Banner tone="stop">{err}</Banner>}
        <p className="text-sm text-ink-2">{t('Crée les écrans numérotés s01, s02… Chacun ouvre la page de connexion de son canal sur le serveur relais : vous vous connectez ensuite une fois dans chaque écran. Le serveur relais utilise les mêmes numéros (docs/ORDER_SCREENS_RESCUE.md).', 'Creates the numbered screens s01, s02… Each opens its channel’s sign-in page on the relay host: you then sign in once in each screen. The relay host uses the same numbers (docs/ORDER_SCREENS_RESCUE.md).')}</p>
        {existing.length > 0 && <Banner tone="info">{t(`${existing.length} écran(s) déjà enregistré(s). Les nombres ci-dessous complètent 18 comptes par plateforme ; ils peuvent être ajustés. Les écrans et connexions existants sont conservés.`, `${existing.length} screen(s) already registered. The counts below fill the gaps toward 18 accounts per platform; you can adjust them. Existing screens and sign-ins are preserved.`)}</Banner>}
        <div className="grid grid-cols-3 gap-2">
          {(['doordash', 'ubereats', 'skip'] as const).map((p) => (
            <Field key={p} label={<span className="inline-flex items-center gap-1.5"><span className={cn('size-2 rounded-full', PLATFORM_DOT[p])} />{platformLabel(p)}</span>}>
              <Input type="number" min={0} max={MAX_SLOTS} value={counts[p]} onChange={(e) => setCounts((c) => ({ ...c, [p]: num(e.target.value) }))} />
            </Field>
          ))}
        </div>
        <Field label={t('Commencer au numéro', 'Start at number')}
          hint={total ? t(`Crée ${slot(start)} à ${slot(last)} : un compte par écran, chacun avec sa propre connexion. Plusieurs serveurs relais ? Lancez-le une fois par serveur, avec son adresse et son numéro de départ.`, `Creates ${slot(start)} to ${slot(last)}: one account per screen, each with its own sign-in. Several relay hosts? Run it once per host, with its address and start number.`) : undefined}
          error={last > MAX_SLOTS ? t(`${MAX_SLOTS} écrans au plus (s01 à s${MAX_SLOTS}).`, `${MAX_SLOTS} screens at most (s01 to s${MAX_SLOTS}).`) : undefined}>
          <Input type="number" min={1} max={MAX_SLOTS} value={start} onChange={(e) => setStart(Math.max(1, Math.min(MAX_SLOTS, Math.floor(Number(e.target.value) || 1))))} />
        </Field>
        <Field label={t('Succursale', 'Location')}>
          <Select value={locationCode} onChange={(e) => setLocation(e.target.value)}>{locations.map((l) => <option key={l.code} value={l.code}>{shortLoc(l.name)}</option>)}</Select>
        </Field>
        <Field label={t('Adresse du serveur relais', 'Relay host address')}
          hint={t('Ex. https://ecrans.exemple.ca/ — chaque écran sera à …/s01/, …/s02/. Jamais de mot de passe dans l’adresse.', 'E.g. https://screens.example.ca/ — each screen will be at …/s01/, …/s02/. Never a password in the address.')}>
          <Input value={baseUrl} inputMode="url" placeholder="https://" onChange={(e) => setBaseUrl(e.target.value)} />
        </Field>
      </div>
    </Modal>
  );
}

function ScreenDialog({ screen, locations, paused, canWrite, onClose, onDone }: DraftAccess & { screen: Screen | null; locations: Array<{ code: string; name: string }>; onClose: () => void; onDone: (name: string) => void }) {
  const { t } = useI18n();
  const [f, setF] = useState<Form>(() => ({
    name: screen?.name ?? '', platform: screen?.platform ?? 'doordash', locationCode: screen?.locationCode ?? locations[0]?.code ?? '', viewUrl: relayView(screen?.viewUrl ?? '').address,
    storeIds: (screen?.storeIds ?? []).join(', '),
  }));
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const set = <K extends keyof Form>(k: K, v: Form[K]) => setF((x) => ({ ...x, [k]: v }));
  async function go() {
    if (paused || !canWrite(screen ?? undefined)) return;
    setBusy(true); setErr('');
    try {
      const r = await api<{ screen: Screen }>(screen ? `/api/foodhub/screens/${screen.id}` : '/api/foodhub/screens', { method: screen ? 'PATCH' : 'POST', body: JSON.stringify(f) });
      onDone(r.screen.name);
    } catch (e) { if (!(e instanceof ApiError && e.status === 499)) setErr(e instanceof Error ? e.message : String(e)); }
    finally { setBusy(false); }
  }
  return (
    <Modal title={screen ? t('Modifier l’écran', 'Edit screen') : t('Ajouter un écran', 'Add a screen')} onClose={onClose}
      footer={<><Button variant="ghost" size="lg" onClick={onClose}>{t('Annuler', 'Cancel')}</Button><Button size="lg" loading={busy} disabled={paused} onClick={go}>{t('Enregistrer', 'Save')}</Button></>}>
      <div className="space-y-3">
        {paused && <DraftPaused />}
        {err && <Banner tone="stop">{err}</Banner>}
        <Field label={t('Canal', 'Channel')}>
          <Select value={f.platform} onChange={(e) => set('platform', e.target.value as Platform)}>{PLATFORMS.map((p) => <option key={p.value} value={p.value}>{p.label}</option>)}</Select>
        </Field>
        <Field label={t('Nom', 'Name')} hint={t('Ex. « DoorDash — PPP NDG »', 'E.g. “DoorDash — PPP NDG”')}>
          <Input value={f.name} maxLength={60} onChange={(e) => set('name', e.target.value)} />
        </Field>
        <Field label={t('Succursale', 'Location')}>
          <Select value={f.locationCode} onChange={(e) => set('locationCode', e.target.value)}>{locations.map((l) => <option key={l.code} value={l.code}>{shortLoc(l.name)}</option>)}</Select>
        </Field>
        <Field label={t('Adresse de l’écran (serveur relais)', 'Screen address (relay host)')}
          hint={t('L’adresse https de cet écran sur le serveur relais, ex. https://ecrans.exemple.ca/s01/. Jamais de mot de passe dans l’adresse.', 'This screen’s https address on the relay host, e.g. https://screens.example.ca/s01/. Never a password in the address.')}>
          <Input value={f.viewUrl} inputMode="url" placeholder="https://" onChange={(e) => set('viewUrl', e.target.value)} />
        </Field>
        <Field label={t('Magasins affichés (facultatif)', 'Stores shown (optional)')}
          hint={t('Les numéros de magasin de la plateforme que ce compte affiche, séparés par des virgules. Un magasin protégé est marqué « protégé ».', 'The platform store numbers this account shows, separated by commas. A protected store is marked “protected”.')}>
          <Input value={f.storeIds} inputMode="numeric" onChange={(e) => set('storeIds', e.target.value)} />
        </Field>
      </div>
    </Modal>
  );
}

// ---- "Enter in Clover": the order this screen shows, typed in a few taps (lib/foodhub/screen-entry.ts) ----

type EntryItem = { ref: string; name: string; price: number; available: boolean; options: Array<{ group: string; ref: string; name: string; price: number }> };
type EntryStore = { channelStoreId: string; brandName: string; menu: Array<{ category: string; items: EntryItem[] }> };
type CartLine = { key: number; ref?: string; name: string; unitPrice: number; quantity: number; note: string; options: EntryItem['options']; picked: string[] };
const money = (n: number) => `${n.toFixed(2)} $`;

function EntryDialog({ screen, paused, canWrite, outage, onChanged, onClose, onDone }: DraftAccess & { outage: number; onChanged: () => void; screen: Screen; onClose: () => void; onDone: (title: string, body: string) => void }) {
  const { t } = useI18n();
  const [opts, setOpts] = useState<{ blocked: string | null; stores: EntryStore[] } | null>(null);
  const [storeId, setStoreId] = useState('');
  const [code, setCode] = useState('');
  const [customer, setCustomer] = useState('');
  const [fulfillment, setFulfillment] = useState<'delivery' | 'pickup'>('delivery');
  const [note, setNote] = useState('');
  const [search, setSearch] = useState('');
  const [cart, setCart] = useState<CartLine[]>([]);
  const [freeName, setFreeName] = useState('');
  const [freePrice, setFreePrice] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const nextKey = useRef(1);
  const label = platformLabel(screen.platform);

  const [verifiedOutage, setVerifiedOutage] = useState<number | null>(null);
  const [attempt, setAttempt] = useState(0);
  const acceptOptions = useEffectEvent((next: { blocked: string | null; stores: EntryStore[] }) => {
    const previous = opts?.stores.find((s) => s.channelStoreId === storeId);
    const updated = next.stores.find((s) => s.channelStoreId === storeId);
    if (previous && (next.blocked || updated?.brandName !== previous.brandName)) { onChanged(); return; }
    setOpts(next); setVerifiedOutage(outage); setErr('');
    if (!storeId && next.stores.length === 1) setStoreId(next.stores[0].channelStoreId);
  });
  const changed = useEffectEvent(onChanged);
  useEffect(() => {
    if (paused) return;
    const request = new AbortController();
    api<{ blocked: string | null; stores: EntryStore[] }>(`/api/foodhub/screens/${screen.id}/entry`, { signal: request.signal, reloadOnUnauthorized: false })
      .then((options) => { if (!request.signal.aborted) acceptOptions(options); })
      .catch((e) => {
        if (request.signal.aborted) return;
        if (e instanceof ApiError && (e.status === 401 || e.status === 403 || e.status === 404 || e.body.bindingChanged === true)) changed();
        else setErr(e instanceof Error ? e.message : String(e));
      });
    return () => request.abort();
  }, [screen.id, paused, outage, attempt]);

  const store = opts?.stores.find((s) => s.channelStoreId === storeId) ?? null;
  const q = search.trim().toLowerCase();
  const menu = (store?.menu ?? []).map((c) => ({ ...c, items: q ? c.items.filter((i) => i.name.toLowerCase().includes(q)) : c.items })).filter((c) => c.items.length);
  const lineTotal = (l: CartLine) => (l.unitPrice + l.options.filter((o) => l.picked.includes(o.ref)).reduce((s, o) => s + o.price, 0)) * l.quantity;
  const subtotal = cart.reduce((s, l) => s + lineTotal(l), 0);
  const patch = (key: number, p: Partial<CartLine>) => setCart((c) => c.map((l) => (l.key === key ? { ...l, ...p } : l)));
  const drop = (key: number) => setCart((c) => c.filter((x) => x.key !== key));
  const add = (i: EntryItem) => setCart((c) => [...c, { key: nextKey.current++, ref: i.ref, name: i.name, unitPrice: i.price, quantity: 1, note: '', options: i.options, picked: [] }]);
  const addFree = () => {
    const price = Number(freePrice.replace(',', '.'));
    if (!freeName.trim() || !Number.isFinite(price) || price < 0) return;
    setCart((c) => [...c, { key: nextKey.current++, name: freeName.trim(), unitPrice: Math.round(price * 100) / 100, quantity: 1, note: '', options: [], picked: [] }]);
    setFreeName(''); setFreePrice('');
  };

  async function go() {
    if (!ready || !canWrite(screen)) return;
    setBusy(true); setErr('');
    try {
      const r = await api<{ message: string; inClover: boolean; paid: boolean }>(`/api/foodhub/screens/${screen.id}/entry`, {
        method: 'POST',
        body: JSON.stringify({
          bindingRevision: screen.bindingRevision ?? null, channelStoreId: storeId || undefined, orderCode: code, customerName: customer || undefined, fulfillment, note: note || undefined,
          lines: cart.map((l) => ({
            ...(l.ref ? { ref: l.ref } : { name: l.name, unitPrice: l.unitPrice }), quantity: l.quantity, note: l.note || undefined,
            modifiers: l.picked.map((ref) => ({ ref, quantity: 1 })),
          })),
        }),
      });
      onDone(r.inClover && r.paid ? t('Dans Clover, payée', 'In Clover, paid') : t('À vérifier', 'Check it'), r.message);
    } catch (e) {
      if (e instanceof ApiError && e.status === 409 && e.body.bindingChanged === true) onChanged();
      else if (!(e instanceof ApiError && e.status === 499)) setErr(e instanceof Error ? e.message : String(e));
    } finally { setBusy(false); }
  }

  const ready = !paused && verifiedOutage === outage && Boolean(store && code.trim().length >= 3 && cart.length);
  return (
    <Modal size="xl" title={`${t('Entrer dans Clover', 'Enter in Clover')} · ${label}`} subtitle={screen.name} onClose={onClose}
      footer={<>
        <span className="mr-auto text-sm text-ink-2">{t('Sous-total', 'Subtotal')} <strong className="text-ink">{money(subtotal)}</strong> + {t('taxes', 'taxes')}</span>
        <Button variant="ghost" size="lg" onClick={onClose}>{t('Annuler', 'Cancel')}</Button>
        <Button size="lg" loading={busy} disabled={!ready} onClick={go} icon={<Receipt className="size-4" />}>{t('Envoyer à Clover (payée)', 'Send to Clover (paid)')}</Button>
      </>}>
      <div className="space-y-3">
        {paused && <DraftPaused />}
        <p className="text-sm text-ink-2">{t(
          `Tapez la commande que montre l’écran ${label}. Elle part dans Clover aux prix ${label}, déjà PAYÉE par « ${label} » (la caisse ne demande rien), et le billet s’imprime. ${label} n’en sait rien : acceptez, préparez et annulez dans l’écran.`,
          `Type the order the ${label} screen shows. It goes to Clover at ${label} prices, already PAID by “${label}” (the register asks for nothing), and the ticket prints. ${label} is not told: accept, prepare and cancel inside the screen.`)}</p>
        {err && <Banner tone="stop">{err}</Banner>}
        {!paused && verifiedOutage !== outage && (err
          ? <Button variant="outline" onClick={() => { setErr(''); setAttempt((n) => n + 1); }}>{t('Revérifier le magasin', 'Check store again')}</Button>
          : <p role="status" className="text-sm text-ink-2">{t('Vérification du magasin…', 'Checking store assignment…')}</p>)}
        {opts?.blocked && <Banner tone="warn">{opts.blocked}</Banner>}
        {opts && !opts.blocked && (
          <>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <Field label={t('Magasin (marque)', 'Store (brand)')} required>
                <Select value={storeId} onChange={(e) => { setStoreId(e.target.value); setCart([]); }}>
                  {opts.stores.length > 1 && <option value="">{t('Choisir…', 'Choose…')}</option>}
                  {opts.stores.map((s) => <option key={s.channelStoreId} value={s.channelStoreId}>{s.brandName}</option>)}
                </Select>
              </Field>
              <Field label={t('N° de commande', 'Order number')} hint={t('Comme sur l’écran', 'As on the screen')} required>
                <Input value={code} maxLength={40} autoFocus onChange={(e) => setCode(e.target.value)} placeholder="#A1B2C3" />
              </Field>
              <Field label={t('Prénom du client', 'Customer first name')}>
                <Input value={customer} maxLength={40} onChange={(e) => setCustomer(e.target.value)} />
              </Field>
              <Field label={t('Type', 'Type')}>
                <Select value={fulfillment} onChange={(e) => setFulfillment(e.target.value as 'delivery' | 'pickup')}>
                  <option value="delivery">{t('Livraison', 'Delivery')}</option>
                  <option value="pickup">{t('Pour emporter', 'Pickup')}</option>
                </Select>
              </Field>
            </div>
            {store && (
              <div className="grid gap-3 lg:grid-cols-2">
                <div className="min-w-0">
                  <div className="relative mb-2">
                    <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-ink-3" aria-hidden />
                    <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder={t('Chercher un plat', 'Find a dish')} aria-label={t('Chercher un plat', 'Find a dish')} className="pl-8" />
                  </div>
                  <div className="max-h-[50vh] overflow-y-auto rounded-md border border-line">
                    {menu.length === 0 && <p className="p-3 text-sm text-ink-3">{store.menu.length ? t('Aucun plat trouvé.', 'No dish found.') : t('Pas de menu pour cette marque : ajoutez les plats à la main ci-dessous.', 'No menu for this brand: add the dishes by hand below.')}</p>}
                    {menu.map((c) => (
                      <div key={c.category}>
                        <div className="sticky top-0 bg-sunken px-3 py-1 text-xs font-bold uppercase text-ink-2">{c.category}</div>
                        {c.items.map((i) => (
                          <button key={i.ref} type="button" onClick={() => add(i)} className="flex w-full items-center gap-2 border-t border-line px-3 py-2 text-left text-sm hover:bg-sunken">
                            <Plus className="size-4 shrink-0 text-ink-3" aria-hidden />
                            <span className="min-w-0 flex-1 truncate">{i.name}{!i.available && <span className="ml-1 text-xs text-ink-3">({t('épuisé', 'sold out')})</span>}</span>
                            <span className="shrink-0 tabular-nums text-ink-2">{money(i.price)}</span>
                          </button>
                        ))}
                      </div>
                    ))}
                  </div>
                  <div className="mt-2 flex gap-2">
                    <Input value={freeName} maxLength={80} onChange={(e) => setFreeName(e.target.value)} placeholder={t('Plat absent du menu', 'Dish not in the menu')} aria-label={t('Plat absent du menu', 'Dish not in the menu')} />
                    <Input value={freePrice} inputMode="decimal" onChange={(e) => setFreePrice(e.target.value)} placeholder="0.00" aria-label={t('Prix', 'Price')} className="w-24" />
                    <Button variant="outline" onClick={addFree} disabled={!freeName.trim() || !freePrice.trim()}>{t('Ajouter', 'Add')}</Button>
                  </div>
                </div>
                <div className="min-w-0">
                  <div className="mb-2 text-sm font-semibold text-ink-2">{t('Commande', 'Order')} ({cart.reduce((s, l) => s + l.quantity, 0)})</div>
                  {cart.length === 0 && <p className="rounded-md border border-dashed border-line p-3 text-sm text-ink-3">{t('Touchez les plats à gauche.', 'Tap the dishes on the left.')}</p>}
                  <ul className="space-y-2">
                    {cart.map((l) => (
                      <li key={l.key} className="rounded-md border border-line p-2">
                        <div className="flex items-center gap-2">
                          <button type="button" aria-label={t('Moins', 'Less')} className="inline-flex size-7 items-center justify-center rounded-sm border border-line" onClick={() => (l.quantity > 1 ? patch(l.key, { quantity: l.quantity - 1 }) : drop(l.key))}><Minus className="size-3.5" /></button>
                          <span className="w-6 text-center font-bold tabular-nums">{l.quantity}</span>
                          <button type="button" aria-label={t('Plus', 'More')} className="inline-flex size-7 items-center justify-center rounded-sm border border-line" onClick={() => patch(l.key, { quantity: Math.min(50, l.quantity + 1) })}><Plus className="size-3.5" /></button>
                          <span className="min-w-0 flex-1 truncate text-sm font-semibold">{l.name}</span>
                          <span className="shrink-0 text-sm tabular-nums">{money(lineTotal(l))}</span>
                          <button type="button" aria-label={t('Retirer', 'Remove')} className="inline-flex size-7 items-center justify-center rounded-sm text-ink-3 hover:text-stop" onClick={() => drop(l.key)}><X className="size-3.5" /></button>
                        </div>
                        {l.options.length > 0 && (
                          <div className="mt-1.5 flex flex-wrap gap-1.5">
                            {l.options.map((o) => {
                              const on = l.picked.includes(o.ref);
                              return (
                                <button key={o.ref} type="button" aria-pressed={on} title={o.group}
                                  onClick={() => patch(l.key, { picked: on ? l.picked.filter((r) => r !== o.ref) : [...l.picked, o.ref] })}
                                  className={cn('rounded-full border px-2 py-0.5 text-xs', on ? 'border-brand bg-brand text-white' : 'border-line text-ink-2 hover:bg-sunken')}>
                                  {o.name}{o.price > 0 ? ` +${money(o.price)}` : ''}
                                </button>
                              );
                            })}
                          </div>
                        )}
                        <Input value={l.note} maxLength={120} onChange={(e) => patch(l.key, { note: e.target.value })} placeholder={t('Note pour ce plat (sans oignon…)', 'Note for this dish (no onion…)')} aria-label={t('Note pour ce plat', 'Note for this dish')} className="mt-1.5 h-8 text-sm" />
                      </li>
                    ))}
                  </ul>
                  <Field label={t('Note de la commande', 'Order note')} className="mt-2">
                    <Input value={note} maxLength={200} onChange={(e) => setNote(e.target.value)} placeholder={t('Ex. sans ustensiles', 'E.g. no cutlery')} />
                  </Field>
                </div>
              </div>
            )}
          </>
        )}
      </div>
    </Modal>
  );
}
