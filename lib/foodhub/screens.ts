// Platform screens ("Écrans des plateformes"): the Uber Eats Orders and DoorDash Order Manager screens, shown live inside
// Food Hub. Each screen is a real browser running on the screen relay host (deploy/screens/), signed in ONCE by the
// owner, inside the screen itself. Food Hub never stores, sees or types a platform password: it only keeps the screen's
// view address and the relay agent's heartbeat (is the screen up, is it still signed in, page title).
//
// Why: without an order integration, the platform tablet is the only place orders arrive, and a tablet that drops its
// Wi-Fi or its sign-in loses orders silently. The relay host keeps the sessions on a wired server, the agent reloads a
// frozen page by itself, and the Watchtower rings (screen → SMS → call) when a screen goes down or asks to sign in again.
//
// What the agent reads from each page: its address host and its title (for example "(2) Orders"), nothing else.
// In Android mode (heartbeat v2) it reads which app is in front and how many notifications the order app shows, never
// their text. It never clicks, accepts or reads orders: orders keep reaching Clover through the platform's own path.
import crypto from 'node:crypto';
import { z } from 'zod';
import { currentPortalEntry, isWebOrderView, PORTAL_ENTRY } from '../../deploy/screens/agent/portals.mjs';
import { logActivity, type Actor } from './activity';
import { isProtectedDoorDashId } from './doordash/guard';
import { FORBIDDEN_STORE_IDS } from './public-directory';
import { getAdapter } from './adapters';
import { lastOrderTimes } from './order-retry';
import { cloverBaseUrl, cloverReadiness } from './pos/clover';
import type { ChannelKey } from './types';
import { parseWall, type WallState } from '../ui/screens-layout';
import { getRepo } from './repo';
import { safeEqual } from './session';
import { captureBindingSnapshot } from './screen-capture-binding';

export const SCREENS = 'platform_screens';
/** A screen whose agent has not reported for this long is offline. The agent reports every 20 s. */
export const SCREEN_OFFLINE_AFTER_MS = 120_000;
/** Shorter tokens are refused: the token is the only lock on the heartbeat route. */
export const MIN_AGENT_TOKEN = 24;

export const SCREEN_PLATFORMS = ['ubereats', 'doordash', 'skip', 'other'] as const;
export type ScreenPlatform = (typeof SCREEN_PLATFORMS)[number];
export const SCREEN_PLATFORM_LABEL: Record<ScreenPlatform, string> = { ubereats: 'Uber Eats', doordash: 'DoorDash', skip: 'SkipTheDishes', other: 'Autre / Other' };

/** What the agent saw on the page: ok, the platform's sign-in page, a crashed / error page, or an empty page. */
export const SCREEN_STATES = ['ok', 'login', 'crashed', 'blank'] as const;
export type ScreenState = (typeof SCREEN_STATES)[number];

/** web = the platform's merchant web page in a browser; android = the platform's Android app (heartbeat v2). */
export const SCREEN_MODES = ['web', 'android'] as const;
export type ScreenMode = (typeof SCREEN_MODES)[number];

/** reload = reload the page (Android: bring the order app back); open = go to the platform's start page (`url`). */
export interface ScreenCommand { kind: 'reload' | 'open' | 'login-fill'; url?: string; at: string; by: string }

/** Each platform's merchant page a screen opens on (its sign-in page while signed out). Override per environment. */
const DEFAULT_START: Record<ScreenPlatform, string | null> = {
  ...PORTAL_ENTRY,
  other: null,
};
const START_ENV: Record<ScreenPlatform, string> = {
  doordash: 'FOODHUB_SCREEN_START_DOORDASH', ubereats: 'FOODHUB_SCREEN_START_UBEREATS', skip: 'FOODHUB_SCREEN_START_SKIP', other: 'FOODHUB_SCREEN_START_OTHER',
};
/** A screen is only ever sent to the platforms' own sites (the relay agent checks the same list). */
const PLATFORM_BY_HOST = {
  'doordash.com': 'doordash', 'ubereats.com': 'ubereats', 'uber.com': 'ubereats', 'skipthedishes.com': 'skip',
} as const;
export const SCREEN_ALLOWED_HOSTS = Object.keys(PLATFORM_BY_HOST) as ReadonlyArray<keyof typeof PLATFORM_BY_HOST>;

function platformFromHost(host: string | null | undefined): ScreenPlatform | undefined {
  const suffix = SCREEN_ALLOWED_HOSTS.find((domain) => host === domain || host?.endsWith(`.${domain}`));
  return suffix && PLATFORM_BY_HOST[suffix];
}

export function allowedScreenUrl(raw: string | null | undefined): boolean {
  try {
    const u = new URL(String(raw ?? ''));
    return u.protocol === 'https:' && !u.username && !u.password && Boolean(platformFromHost(u.hostname));
  } catch { return false; }
}

export function screenStartUrl(platform: ScreenPlatform, env: Record<string, string | undefined> = process.env): string | null {
  const v = env[START_ENV[platform]]?.trim() || DEFAULT_START[platform];
  return v && allowedScreenUrl(v) ? currentPortalEntry(platform, v) : null;
}

/** Numbered screens made by "Set up screens": ids s01, s02… so the relay host's list uses the same ids (no copying). */
export const SLOT_ID = /^s\d{2}$/;
/** s01 … s99: e.g. 18 DoorDash + 18 Uber Eats + 18 Skip = 54 accounts, each its own screen and its own sign-in. */
export const MAX_SLOTS = 99;
export const slotId = (n: number) => `s${String(n).padStart(2, '0')}`;

export interface PlatformScreen {
  id: string;
  name: string;
  platform: ScreenPlatform;
  locationCode: string;
  /** The screen's live view on the relay host (https). Never carries a user name or password. */
  viewUrl: string;
  createdBy: string;
  createdAt: string;
  /** New generation whenever the screen changes kitchen or merchant stores. Persists after confirmation. */
  bindingRevision?: string | null;
  /** The current generation the manager must confirm after checking the merchant portal. */
  bindingConfirmationId?: string | null;
  bindingConfirmedAt?: string | null;
  lastSeenAt?: string | null;
  state?: ScreenState | null;
  /** Page title as the agent read it, e.g. "(2) Orders". */
  pageTitle?: string | null;
  /** Host of the page the browser shows (e.g. merchants.ubereats.com). */
  pageHost?: string | null;
  /** Number in brackets at the start of the page title, when the platform shows one. */
  titleCount?: number | null;
  /** Reloads the agent made by itself since it started (frozen / crashed page). */
  autoReloads?: number | null;
  agentVersion?: string | null;
  /** Waiting for the agent's next heartbeat. */
  command?: ScreenCommand | null;
  /** How the agent runs this screen (heartbeat v2). A v1 agent is web. */
  mode?: ScreenMode | null;
  /** Android: the package of the app in front (e.g. the order app). Never any text from the screen. */
  app?: string | null;
  /** Since when orders have been waiting on this screen (the count went up from 0, or dropped and stayed above 0). */
  waitingSince?: string | null;
  /** An attached sign-in window exists, but the web agent cannot tell which merchant window is active. */
  foregroundUncertain?: boolean;
  /** The relay sees a web portal, but cannot verify the merchant’s live order list. */
  orderCountUncertain?: boolean;
  /** A previously positive count needs a new uninterrupted observation before it can trigger an alert. */
  waitingReadInterrupted?: boolean;
  /** The platform's own store ids this screen shows: one account often shows several stores. */
  storeIds?: string[];
  /** Web agent 1.5+: whether its order reader runs (Food Hub allows the platform AND the relay host has a rule). */
  captureReader?: 'on' | 'off' | null;
}

// Merchant packages shipped by the Android relay kit. Missing or unknown identities remain compatible with older agents.
const PLATFORM_BY_ORDER_APP = new Map<string, ScreenPlatform>([
  ['com.dd.ddmerchant', 'doordash'], ['com.uber.restaurants', 'ubereats'], ['ca.skipthedishes.dashboard', 'skip'],
]);
const EMPTY_MERCHANT_SIGNAL = { pageTitle: null, pageHost: null, titleCount: null, waitingSince: null, waitingReadInterrupted: false, foregroundUncertain: false, orderCountUncertain: false, app: null } as const;

const EMPTY_RELAY_OBSERVATION = { ...EMPTY_MERCHANT_SIGNAL, lastSeenAt: null, state: null, mode: null, agentVersion: null, autoReloads: null, captureReader: null } as const;

function verifiedScreenSignal(screen: PlatformScreen): PlatformScreen {
  // Mixed-version servers may have saved a heartbeat while the manager was checking the new restaurant.
  if (screen.bindingConfirmationId) return { ...screen, ...EMPTY_RELAY_OBSERVATION };
  const reported = screen.mode === 'android'
    ? PLATFORM_BY_ORDER_APP.get(screen.app ?? '')
    : platformFromHost(screen.pageHost?.replace(/\.$/, ''));
  if (screen.platform !== 'other' && reported && reported !== screen.platform) {
    return { ...screen, ...EMPTY_MERCHANT_SIGNAL, state: 'blank' };
  }
  // Previous releases saved the host but not the route. Wait for a fresh heartbeat to qualify an old web badge.
  if (screen.mode !== 'android' && screen.state === 'ok' && screen.orderCountUncertain === undefined) {
    return { ...screen, orderCountUncertain: true, titleCount: null, pageTitle: null, waitingSince: null,
      waitingReadInterrupted: !!screen.titleCount || !!screen.waitingReadInterrupted };
  }
  return screen;
}

export type ScreenStatus = 'online' | 'login_required' | 'error' | 'offline' | 'never' | 'binding_unverified';

export function screenStatus(s: PlatformScreen, now = Date.now()): ScreenStatus {
  if (s.bindingConfirmationId) return 'binding_unverified';
  if (!s.lastSeenAt) {
    // A newly enrolled slot has no proof of service. A manager-confirmed transfer has a known monitoring start.
    return s.bindingConfirmedAt && now - Date.parse(s.bindingConfirmedAt) > SCREEN_OFFLINE_AFTER_MS ? 'offline' : 'never';
  }
  if (now - Date.parse(s.lastSeenAt) > SCREEN_OFFLINE_AFTER_MS) return 'offline';
  // Reachability is independent of whether the relay can confirm the current order list.
  if (s.foregroundUncertain || s.orderCountUncertain) return 'online';
  if (s.state === 'login') return 'login_required';
  if (s.state === 'crashed' || s.state === 'blank') return 'error';
  return 'online';
}

/**
 * The view address must be https (http only for this machine), and never carry a user name or password: anyone who
 * can read Food Hub settings would see them. The relay host is protected by its own sign-in or access policy.
 */
export function checkViewUrl(raw: unknown, env: Record<string, string | undefined> = process.env): { url: string } | { error: string } {
  const text = String(raw ?? '').trim();
  if (!text) return { error: 'Adresse de l’écran requise. / Screen address required.' };
  if (text.length > 500) return { error: 'Adresse trop longue. / Address too long.' };
  let u: URL;
  try { u = new URL(text); } catch { return { error: 'Adresse invalide. / Invalid address.' }; }
  if (u.username || u.password) return { error: 'Ne mettez jamais de nom d’utilisateur ni de mot de passe dans l’adresse. / Never put a user name or password in the address.' };
  const hosts = viewHosts(env);
  // Owners type their platform passwords inside these frames: once the relay host is named, a screen can only show it
  // (a fake "sign-in" page elsewhere can never be put on the wall).
  if (hosts.length) {
    if (u.protocol !== 'https:' || !hosts.some((h) => u.hostname === h || u.hostname.endsWith(`.${h}`))) {
      return { error: `L’écran doit être sur le serveur relais (${hosts.join(', ')}). / The screen must be on the relay host (${hosts.join(', ')}).` };
    }
    return { url: u.toString() };
  }
  const local = u.hostname === 'localhost' || u.hostname === '127.0.0.1';
  if (u.protocol !== 'https:' && !(u.protocol === 'http:' && local)) return { error: 'L’adresse doit commencer par https://. / The address must start with https://.' };
  return { url: u.toString() };
}

/** FOODHUB_SCREENS_VIEW_HOSTS: the relay host name(s), comma-separated (e.g. "ecrans.on2go.ca"). Empty = any https. */
export function viewHosts(env: Record<string, string | undefined> = process.env): string[] {
  return String(env.FOODHUB_SCREENS_VIEW_HOSTS ?? '').split(',').map((h) => h.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '')).filter(Boolean);
}

export async function listScreens(): Promise<PlatformScreen[]> {
  return (await getRepo().listDocs<PlatformScreen>(SCREENS, { limit: 200 })).map((d) => verifiedScreenSignal(d.data))
    .sort((a, b) => (a.locationCode + a.platform + a.name).localeCompare(b.locationCode + b.platform + b.name));
}

export async function getScreen(id: string): Promise<PlatformScreen | null> {
  const screen = (await getRepo().getDoc<PlatformScreen>(SCREENS, id))?.data;
  return screen ? verifiedScreenSignal(screen) : null;
}

type ScreenScope = (locationCode: string) => boolean;
type ScreenCommandScope = (locationCode: string, pendingConfirmation?: string | null) => boolean;

function screenDocument(s: PlatformScreen) {
  return { id: s.id, key: s.locationCode, at: s.createdAt, data: s };
}

class ScreenWriteConflict extends Error {}

async function changeScreen(id: string, edit: (s: PlatformScreen) => PlatformScreen | { error: string } | null) {
  const repo = getRepo();
  for (let attempt = 0; attempt < 3; attempt++) {
    const snapshot = await repo.getDocSnapshot<PlatformScreen>(SCREENS, id);
    if (!snapshot) return null;
    const previous = verifiedScreenSignal(snapshot.doc.data);
    const screen = edit(previous);
    if (!screen || 'error' in screen) return screen;
    if (screen === previous) return { previous, screen, changed: false };
    if (await repo.replaceDocIfVersion(SCREENS, screenDocument(screen), snapshot.version)) return { previous, screen, changed: true };
  }
  throw new ScreenWriteConflict('Platform screen changed while saving. Try again.');
}

const cleanName = (v: unknown, platform: ScreenPlatform) => String(v ?? '').trim().slice(0, 60) || SCREEN_PLATFORM_LABEL[platform];
const asPlatform = (v: unknown): ScreenPlatform | null => (SCREEN_PLATFORMS as readonly string[]).includes(String(v)) ? (v as ScreenPlatform) : null;

/** "27870472, 28040070" or ['27870472'] → unique store ids. Store ids only: digits, letters, ':', '_' or '-'. */
export function cleanStoreIds(v: unknown): { ids: string[] } | { error: string } {
  const parts = (Array.isArray(v) ? v : String(v ?? '').split(/[\s,;]+/)).map((x) => String(x ?? '').trim()).filter(Boolean);
  const ids = [...new Set(parts)];
  if (ids.length > 30) return { error: '30 magasins au plus par écran. / 30 stores at most per screen.' };
  const bad = ids.find((x) => !/^[A-Za-z0-9:_-]{1,40}$/.test(x));
  if (bad) return { error: `Numéro de magasin invalide : ${bad.slice(0, 40)} / Invalid store id.` };
  return { ids };
}

function sameStoreIds(left: string[] = [], right: string[] = []): boolean {
  const a = new Set(left);
  const b = new Set(right);
  return a.size === b.size && [...a].every(id => b.has(id));
}

/** Store ids on this screen that nobody may act on from Food Hub (Po Poulet NDG and every locked DoorDash store). */
export function protectedStoreIds(s: Pick<PlatformScreen, 'storeIds'>): string[] {
  return (s.storeIds ?? []).filter((id) => FORBIDDEN_STORE_IDS.has(id) || isProtectedDoorDashId(id));
}

export async function addScreen(input: { name?: unknown; platform?: unknown; locationCode: string; viewUrl?: unknown; storeIds?: unknown }, actor: Actor): Promise<PlatformScreen | { error: string }> {
  const platform = asPlatform(input.platform);
  if (!platform) return { error: 'Choisissez la plateforme. / Choose the platform.' };
  const url = checkViewUrl(input.viewUrl);
  if ('error' in url) return url;
  const stores = cleanStoreIds(input.storeIds);
  if ('error' in stores) return stores;
  const screen: PlatformScreen = {
    id: crypto.randomUUID(), name: cleanName(input.name, platform), platform, locationCode: input.locationCode, viewUrl: url.url,
    createdBy: actor.name, createdAt: new Date().toISOString(), lastSeenAt: null, state: null, storeIds: stores.ids,
  };
  if (!(await getRepo().insertDocIfNew(SCREENS, screenDocument(screen)))) throw new Error('Platform screen already exists.');
  await logActivity({ actor: actor.name, source: actor.source, kind: 'device', action: 'screen_added', status: 'success', locationCode: screen.locationCode, summary: `Platform screen "${screen.name}" (${SCREEN_PLATFORM_LABEL[platform]}) added` });
  return screen;
}

export async function updateScreen(id: string, patch: { name?: unknown; platform?: unknown; locationCode?: string; viewUrl?: unknown; storeIds?: unknown }, actor: Actor, inScope?: ScreenScope): Promise<PlatformScreen | { error: string } | null> {
  const result = await changeScreen(id, (s) => {
    if (inScope && !inScope(s.locationCode)) return null;
    const next = { ...s };
    if (patch.platform !== undefined) {
      const p = asPlatform(patch.platform);
      if (!p) return { error: 'Choisissez la plateforme. / Choose the platform.' };
      if (p !== s.platform) {
        // Only a heartbeat after the switch can establish readiness for the new channel.
        const url = screenStartUrl(p);
        Object.assign(next, EMPTY_MERCHANT_SIGNAL);
        next.platform = p;
        next.state = next.lastSeenAt ? 'blank' : null;
        next.command = url ? { kind: 'open', url, at: new Date().toISOString(), by: actor.name } : null;
      }
    }
    if (patch.name !== undefined) next.name = cleanName(patch.name, next.platform);
    if (patch.locationCode) next.locationCode = patch.locationCode;
    if (patch.viewUrl !== undefined) {
      const url = checkViewUrl(patch.viewUrl);
      if ('error' in url) return url;
      next.viewUrl = url.url;
    }
    if (patch.storeIds !== undefined) {
      const stores = cleanStoreIds(patch.storeIds);
      if ('error' in stores) return stores;
      if (!sameStoreIds(s.storeIds, stores.ids)) next.storeIds = stores.ids;
    }
    const merchantChanged = next.locationCode !== s.locationCode || next.viewUrl !== s.viewUrl || !sameStoreIds(next.storeIds, s.storeIds);
    if (merchantChanged || (s.bindingConfirmationId && next.platform !== s.platform)) {
      const revision = crypto.randomUUID();
      Object.assign(next, EMPTY_RELAY_OBSERVATION, { bindingRevision: revision, bindingConfirmationId: revision, bindingConfirmedAt: null });
      // A platform switch explicitly queues the new start page; never carry an instruction from the previous binding.
      if (next.platform === s.platform) next.command = null;
    }
    return next;
  });
  if (!result || 'error' in result) return result;
  const { screen } = result;
  await logActivity({ actor: actor.name, source: actor.source, kind: 'device', action: 'screen_updated', status: 'success', locationCode: screen.locationCode, summary: `Platform screen "${screen.name}" updated` });
  return screen;
}

/** Only the console may confirm the exact restaurant binding displayed to an authorized manager. */
export async function confirmScreenBinding(id: string, expected: unknown, actor: Actor, inScope: ScreenScope) {
  const stale = { error: 'Cette affectation a changé. Rouvrez l’écran. / This assignment changed. Reopen the screen.' };
  const result = await changeScreen(id, (screen) => {
    if (!inScope(screen.locationCode)) return null;
    if (!screen.bindingConfirmationId || screen.bindingConfirmationId !== expected) return stale;
    return { ...screen, ...EMPTY_RELAY_OBSERVATION, bindingConfirmationId: null, bindingConfirmedAt: new Date().toISOString() };
  }).catch((error: unknown) => {
    if (error instanceof ScreenWriteConflict) return stale;
    throw error;
  });
  if (!result || 'error' in result) return result;
  const { screen } = result;
  await logActivity({ actor: actor.name, source: actor.source, kind: 'device', action: 'screen_binding_confirmed', status: 'success', locationCode: screen.locationCode, summary: `Restaurant binding confirmed for platform screen "${screen.name}"` });
  return screen;
}

export async function removeScreen(id: string, actor: Actor, inScope?: ScreenScope): Promise<boolean> {
  const repo = getRepo();
  const snapshot = await repo.getDocSnapshot<PlatformScreen>(SCREENS, id);
  if (!snapshot || (inScope && !inScope(snapshot.doc.data.locationCode))) return false;
  if (!(await repo.deleteDocIfVersion(SCREENS, id, snapshot.version))) return false;
  const s = snapshot.doc.data;
  await logActivity({ actor: actor.name, source: actor.source, kind: 'device', action: 'screen_removed', status: 'success', locationCode: s.locationCode, summary: `Platform screen "${s.name}" removed` });
  return true;
}

/** "Go to the sign-in page" from the console: the agent opens the platform's start page on its next heartbeat. */
export async function requestOpen(id: string, actor: Actor, inScope?: ScreenCommandScope): Promise<PlatformScreen | { error: string } | null> {
  const result = await changeScreen(id, (s) => {
    if (inScope && !inScope(s.locationCode, s.bindingConfirmationId)) return null;
    const url = screenStartUrl(s.platform);
    if (!url) return { error: 'Aucune page de départ pour cette plateforme. / No start page for this platform.' };
    return { ...s, command: { kind: 'open', url, at: new Date().toISOString(), by: actor.name } };
  });
  if (!result || 'error' in result) return result;
  const { screen } = result;
  await logActivity({ actor: actor.name, source: actor.source, kind: 'device', action: 'screen_open', status: 'queued', locationCode: screen.locationCode, summary: `Start page asked for platform screen "${screen.name}"` });
  return screen;
}

export type SetupCounts = Partial<Record<Exclude<ScreenPlatform, 'other'>, number>>;

/**
 * "Set up screens": numbered screens s01, s02… for one location, so many DoorDash, so many Uber Eats, so many Skip.
 * Each one's view address is <base>/sNN/ on the relay host, and each opens its platform's sign-in page. Existing ids are
 * kept as they are (run it again to add more).
 */
export async function setupScreens(input: { baseUrl?: unknown; locationCode: string; counts?: SetupCounts; start?: unknown }, actor: Actor): Promise<{ created: PlatformScreen[]; kept: string[] } | { error: string }> {
  const base = checkViewUrl(input.baseUrl);
  if ('error' in base) return base;
  const plan: ScreenPlatform[] = [];
  for (const p of ['doordash', 'ubereats', 'skip'] as const) {
    const n = Math.floor(Number(input.counts?.[p] ?? 0));
    if (!Number.isFinite(n) || n < 0) return { error: 'Nombre d’écrans invalide. / Invalid number of screens.' };
    for (let i = 0; i < n; i++) plan.push(p);
  }
  if (!plan.length) return { error: 'Choisissez au moins un écran. / Choose at least one screen.' };
  // "Start at" lets the screens be split over several relay hosts (e.g. s01–s27 on one, s28–s54 on another).
  const start = input.start === undefined || input.start === null || input.start === '' ? 1 : Math.floor(Number(input.start));
  if (!Number.isFinite(start) || start < 1 || start > MAX_SLOTS) return { error: `Numéro de départ entre 1 et ${MAX_SLOTS}. / Start number between 1 and ${MAX_SLOTS}.` };
  if (start - 1 + plan.length > MAX_SLOTS) return { error: `${MAX_SLOTS} écrans au plus (s01 à s${MAX_SLOTS}). / ${MAX_SLOTS} screens at most (s01 to s${MAX_SLOTS}).` };
  const root = base.url.endsWith('/') ? base.url : `${base.url}/`;
  const created: PlatformScreen[] = [];
  const kept: string[] = [];
  // Names keep counting across runs: a second host's DoorDash screens follow the first host's (DoorDash 19, 20…).
  const perPlatform: Partial<Record<ScreenPlatform, number>> = {};
  for (const x of await listScreens()) perPlatform[x.platform] = (perPlatform[x.platform] ?? 0) + 1;
  const now = new Date().toISOString();
  for (let i = 0; i < plan.length; i++) {
    const id = slotId(start + i);
    const platform = plan[i];
    if (await getScreen(id)) { kept.push(id); continue; }
    const number = (perPlatform[platform] ?? 0) + 1;
    const url = screenStartUrl(platform);
    const screen: PlatformScreen = {
      id, name: `${SCREEN_PLATFORM_LABEL[platform]} ${number}`, platform, locationCode: input.locationCode, viewUrl: new URL(`${id}/`, root).toString(),
      createdBy: actor.name, createdAt: now, lastSeenAt: null, state: null, storeIds: [],
      command: url ? { kind: 'open', url, at: now, by: actor.name } : null,
    };
    if (!(await getRepo().insertDocIfNew(SCREENS, screenDocument(screen)))) { kept.push(id); continue; }
    perPlatform[platform] = number;
    created.push(screen);
  }
  if (created.length) await logActivity({ actor: actor.name, source: actor.source, kind: 'device', action: 'screens_setup', status: 'success', locationCode: input.locationCode, summary: `${created.length} platform screen(s) set up (${created.map((x) => x.id).join(', ')})` });
  return { created, kept };
}

/** "Reload" from the console: the agent picks it up on its next heartbeat (≤ 20 s). */
export async function requestReload(id: string, actor: Actor, inScope?: ScreenCommandScope): Promise<PlatformScreen | null> {
  const result = await changeScreen(id, (s) => {
    if (inScope && !inScope(s.locationCode, s.bindingConfirmationId)) return null;
    return { ...s, command: { kind: 'reload', at: new Date().toISOString(), by: actor.name } };
  });
  if (!result || 'error' in result) return null;
  const { screen } = result;
  await logActivity({ actor: actor.name, source: actor.source, kind: 'device', action: 'screen_reload', status: 'queued', locationCode: screen.locationCode, summary: `Reload asked for platform screen "${screen.name}"` });
  return screen;
}

/** Owner-authorized sign-in inside the assigned screen. Credentials live only in secret relay-host env vars. */
export async function requestLoginFill(id: string, actor: Actor, inScope?: ScreenCommandScope): Promise<PlatformScreen | { error: string } | null> {
  const result = await changeScreen(id, (s) => {
    if (inScope && !inScope(s.locationCode, s.bindingConfirmationId)) return null;
    if (s.platform === 'other') return { error: 'Connexion automatique seulement pour DoorDash, Uber Eats ou Skip. / Automatic sign-in is only for DoorDash, Uber Eats or Skip.' };
    return { ...s, command: { kind: 'login-fill', at: new Date().toISOString(), by: actor.name } };
  });
  if (!result || 'error' in result) return result;
  const { screen } = result;
  await logActivity({ actor: actor.name, source: actor.source, kind: 'device', action: 'screen_login_fill', status: 'queued', locationCode: screen.locationCode, summary: `Sign-in asked for platform screen "${screen.name}"` });
  return screen;
}

// ---- Relay agent (deploy/screens/agent.mjs) ----

export function agentToken(): string | null {
  const t = (process.env.FOODHUB_SCREENS_AGENT_TOKEN ?? '').trim();
  return t.length >= MIN_AGENT_TOKEN ? t : null;
}

/** Authorization: Bearer <FOODHUB_SCREENS_AGENT_TOKEN>. Off (always false) until the token is set. */
export function agentAuthorized(req: Request): boolean {
  const token = agentToken();
  const m = /^Bearer\s+(.+)$/i.exec(req.headers.get('authorization') ?? '');
  return !!token && !!m && safeEqual(m[1].trim(), token);
}

const screenIdSchema = z.string().min(1).max(64);
const reportSchema = z.object({
  id: screenIdSchema,
  state: z.enum(SCREEN_STATES),
  foregroundUncertain: z.boolean().optional(),
  orderCountUncertain: z.boolean().optional(),
  title: z.string().max(500).optional().nullable(),
  url: z.string().max(2000).optional().nullable(),
  autoReloads: z.number().int().min(0).max(1_000_000).optional().nullable(),
  // v2 (optional, so a v1 agent keeps working): Android mode, the package in front, and a count of waiting orders.
  mode: z.enum(SCREEN_MODES).optional().nullable(),
  app: z.string().max(150).regex(/^[A-Za-z][A-Za-z0-9_]*(\.[A-Za-z0-9_]+)+$/).optional().nullable(),
  waiting: z.number().int().min(0).max(999).optional().nullable(),
  // Web agent 1.5+: its order reader is running ("on") or not. Older agents say nothing (unknown).
  capture: z.enum(['on', 'off']).optional().nullable(),
});
export const heartbeatSchema = z.object({
  assignmentFor: screenIdSchema.optional(),
  proof: z.literal(true).optional(),
  version: z.string().max(40).optional().nullable(),
  screens: z.array(reportSchema).max(MAX_SLOTS),
});
export type Heartbeat = z.infer<typeof heartbeatSchema>;

/** "(3) Orders" → 3. Platforms put the count of waiting orders first in the tab title. */
export function titleCount(title: string | null | undefined): number | null {
  const m = /^\s*\((\d{1,3})\+?\)/.exec(title ?? '');
  return m ? Number(m[1]) : null;
}

const hostOf = (url: string | null | undefined) => { try { return url ? new URL(url).hostname : null; } catch { return null; } };

/**
 * Since when orders wait: set when the count rises from 0, kept while it holds or rises, restarted when it drops but
 * stays above 0 (someone is answering the screen), cleared at 0.
 */
export function nextWaitingSince(prev: Pick<PlatformScreen, 'titleCount' | 'waitingSince'>, count: number | null, now: Date): string | null {
  if (!count) return null;
  const before = prev.titleCount ?? 0;
  if (before <= 0 || count < before || !prev.waitingSince) return now.toISOString();
  return prev.waitingSince;
}

/** Save each screen's report and hand back the commands waiting for it (each command is given once). */
export type AgentCommand = { id: string; kind: ScreenCommand['kind']; url?: string };

// A zero-priced item alone cannot guarantee that Clover will report a zero total.
// Recheck this policy on the capture request as well as on the read-only proof lookup.
export function screenProofSandbox(): boolean {
  return process.env.FOODHUB_FORCE_MEMORY === 'true' && getRepo().mode === 'memory'
    && process.env.FOODHUB_RETRY_TIMER === 'off' && process.env.FOODHUB_CLOVER_RECORD_PAYMENT === 'off'
    && cloverBaseUrl() === 'https://apisandbox.dev.clover.com';
}

type AgentAssignment = { proof?: { mapped: boolean; sandbox: boolean }; id: string; platform: ScreenPlatform; origin: string | null; bindingRevision: string | null };

async function screenAssignment(screen: PlatformScreen | null, proof = false): Promise<AgentAssignment | null> {
  if (!screen) return null;
  const start = screenStartUrl(screen.platform);
  const url = start ? new URL(start) : null;
  const matches = url && (screen.platform === 'other' || platformFromHost(url.hostname) === screen.platform);
  // No readable snapshot means no capture, but heartbeat/portal supervision remains available.
  const snapshot = screen.bindingConfirmationId ? null : await captureBindingSnapshot(screen).catch(() => null);
  // Even an empty destination list has a valid hash. Require one explicitly assigned register
  // for the kitchen, without disclosing store or merchant IDs or trusting the default merchant.
  const assignment = { id: screen.id, platform: screen.platform, origin: matches ? url.origin : null, bindingRevision: snapshot && !snapshot.blocked ? snapshot.bindingRevision : null };
  if (!proof) return assignment;
  const stores = snapshot?.stores ?? [];
  const merchant = stores[0]?.cloverMerchantId;
  const mapped = Boolean(merchant?.trim()) && stores.every((store) => store.cloverMerchantId === merchant);
  return { ...assignment, proof: { mapped, sandbox: screenProofSandbox() } };
}

export function sameScreenBinding(a: PlatformScreen, b: PlatformScreen): boolean {
  return a.createdAt === b.createdAt && a.locationCode === b.locationCode && a.platform === b.platform && a.viewUrl === b.viewUrl
    && sameStoreIds(a.storeIds, b.storeIds) && a.bindingRevision === b.bindingRevision
    && a.bindingConfirmationId === b.bindingConfirmationId;
}

export async function recordHeartbeat(hb: Heartbeat, now = new Date()): Promise<{
  commands: AgentCommand[]; unknown: string[]; assignment?: AgentAssignment | null; partial?: true;
}> {
  const commands: AgentCommand[] = [];
  const unknown: string[] = [];
  let assignment: AgentAssignment | null | undefined;
  let assignmentReported = false;
  const result = () => ({ commands, unknown, ...(assignment === undefined ? {} : { assignment }) });
  for (const r of hb.screens) {
    const requested = r.id === hb.assignmentFor;
    if (requested) assignmentReported = true;
    const mode: ScreenMode = r.mode ?? 'web';
    const foregroundUncertain = mode === 'web' && r.foregroundUncertain === true;
    // Some earlier reporting clients send an explicit count with neither title nor URL.
    const explicitLegacyCount = r.url == null && r.title == null && r.waiting != null;
    const orderCountUncertain = mode === 'web' && !foregroundUncertain && r.state === 'ok'
      && (r.orderCountUncertain === true || (!explicitLegacyCount && !isWebOrderView(r.url, r.title)));
    const webSignalUnknown = foregroundUncertain || orderCountUncertain;
    const title = !webSignalUnknown && r.title ? r.title.slice(0, 120) : null;
    const count = webSignalUnknown || (mode === 'web' && r.state !== 'ok') ? null : titleCount(title) ?? r.waiting ?? null;
    let observed: PlatformScreen | undefined;
    const saved = await changeScreen(r.id, (s) => {
      observed ??= s;
      // An old observation cannot describe a different kitchen/account, or consume its pending command.
      if (!sameScreenBinding(observed, s) || (s.lastSeenAt && Date.parse(s.lastSeenAt) > now.getTime())) return s;
      if (s.bindingConfirmationId) return s.command ? { ...s, command: null } : s;
      // A delayed request received by the server before confirmation cannot establish post-confirmation readiness.
      if (s.bindingConfirmedAt && now.getTime() <= Date.parse(s.bindingConfirmedAt)) return s;
      const gap = now.getTime() - Date.parse(s.lastSeenAt ?? '');
      const sameAndroidApp = mode === 'android' && s.mode === mode && r.state === 'ok' && s.state === 'ok'
        && (s.app ?? null) === (r.app ?? null) && gap >= 0 && gap <= SCREEN_OFFLINE_AFTER_MS;
      const previousCount = s.titleCount ?? 0;
      const sameWebScreen = mode === 'web' && s.mode !== 'android' && gap >= 0 && gap <= SCREEN_OFFLINE_AFTER_MS
        && (foregroundUncertain || r.state === 'ok');
      const unreadable = webSignalUnknown || (mode === 'android' && r.waiting === null);
      const waitingReadInterrupted = (sameWebScreen || sameAndroidApp) && (unreadable
        ? previousCount > 0 || s.waitingReadInterrupted === true
        : !!count && count >= previousCount && s.waitingReadInterrupted === true);
      const previous = mode === 'android' && !sameAndroidApp ? EMPTY_MERCHANT_SIGNAL : s;
      const lastWebState = s.mode === 'android' ? null : s.state;
      return verifiedScreenSignal({
        ...s, lastSeenAt: now.toISOString(), state: webSignalUnknown ? lastWebState : r.state,
        foregroundUncertain, orderCountUncertain, pageTitle: title, pageHost: hostOf(r.url), titleCount: count,
        waitingSince: nextWaitingSince(previous, count, now), waitingReadInterrupted, mode, app: mode === 'android' ? r.app ?? null : null,
        autoReloads: r.autoReloads ?? s.autoReloads ?? null, agentVersion: hb.version ?? s.agentVersion ?? null, command: null,
        captureReader: mode === 'web' ? r.capture ?? null : null,
      });
    }).catch((error: unknown) => {
      if (error instanceof ScreenWriteConflict) return undefined;
      if (!commands.length) throw error;
      console.warn('[foodhub] Screen report could not be confirmed. Returning commands already claimed for this batch.');
      return 'partial' as const;
    });
    if (saved === 'partial') return { ...result(), partial: true };
    if (saved === undefined) continue;
    if (!saved || 'error' in saved) {
      unknown.push(r.id);
      if (requested) assignment = null;
      continue;
    }
    const { previous, screen } = saved;
    if (requested) assignment = await screenAssignment(screen);
    if (!saved.changed) continue;
    const command = previous.command;
    if (command?.kind === 'open' && allowedScreenUrl(command.url)) commands.push({ id: screen.id, kind: 'open', url: currentPortalEntry(screen.platform, command.url!) });
    else if (command?.kind === 'reload') commands.push({ id: screen.id, kind: 'reload' });
    else if (command?.kind === 'login-fill') commands.push({ id: screen.id, kind: 'login-fill' });
    if (!webSignalUnknown && screen.state === 'login' && previous.state !== 'login') {
      await logActivity({ actor: 'Screen relay', source: 'automation', kind: 'device', action: 'screen_signed_out', status: 'failed', locationCode: screen.locationCode, summary: `Platform screen "${screen.name}" asks to sign in again` });
    }
  }
  // An empty lookup neither consumes a command nor invents a fresh observation.
  if (hb.assignmentFor !== undefined && !assignmentReported) {
    try {
      assignment = await screenAssignment(await getScreen(hb.assignmentFor), hb.screens.length === 0 && hb.proof === true);
    } catch (error) {
      if (!commands.length) throw error;
      return { ...result(), partial: true };
    }
  }
  return result();
}

// ---- How each platform's orders reach Food Hub and Clover (shown above the screens wall) ----

const CHANNEL_OF: Record<Exclude<ScreenPlatform, 'other'>, ChannelKey> = { doordash: 'doordash', ubereats: 'uber_eats', skip: 'skip' };

export interface OrderPath {
  platform: ScreenPlatform;
  /** via_clover = the platform's own Clover link, Food Hub reads the orders from Clover; direct = Food Hub's own
   *  connection sends them to Clover; none = only the screen (the tablet's printer or a person enters them). */
  mode: 'via_clover' | 'direct' | 'none';
  /** Food Hub can write orders into Clover (merchant token or the Clover app). */
  cloverReady: boolean;
  lastOrderAt: string | null;
}

export async function orderPaths(): Promise<OrderPath[]> {
  const last = await lastOrderTimes().catch(() => ({} as Partial<Record<ChannelKey, string>>));
  const clover = cloverReadiness().configured;
  return (Object.keys(CHANNEL_OF) as Array<keyof typeof CHANNEL_OF>).map((p) => {
    const r = getAdapter(CHANNEL_OF[p]).readiness();
    return { platform: p, mode: r.viaClover ? 'via_clover' : r.configured ? 'direct' : 'none', cloverReady: clover, lastOrderAt: last[CHANNEL_OF[p]] ?? null };
  });
}

// ---- The wall layout shared by every device (a device's own layout wins once it has one) ----

const WALL_KEY = 'screens:wall:shared';

export async function getSharedWall(): Promise<(WallState & { savedBy?: string; savedAt?: string }) | null> {
  const v = await getRepo().getKv<{ wall: string; by: string; at: string }>(WALL_KEY).catch(() => null);
  return v?.wall ? { ...parseWall(v.wall), savedBy: v.by, savedAt: v.at } : null;
}

export async function saveSharedWall(raw: unknown, actor: Actor): Promise<WallState> {
  const wall = parseWall(typeof raw === 'string' ? raw : JSON.stringify(raw ?? null));
  await getRepo().setKv(WALL_KEY, { wall: JSON.stringify(wall), by: actor.name, at: new Date().toISOString() });
  await logActivity({ actor: actor.name, source: actor.source, kind: 'device', action: 'screens_wall_shared', status: 'success', summary: `Screens wall layout shared with every device (${wall.view})` });
  return wall;
}
