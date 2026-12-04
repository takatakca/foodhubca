// Kitchen tablets (and wall screens). A manager enrols a browser once: it gets a long-lived signed device
// cookie, shows the PIN screen instead of the email sign-in, and sends a heartbeat every 30 s
// (sound on? screen visible? battery?). The Watchtower uses the heartbeat for "your tablet is off" alerts.
import crypto from 'node:crypto';
import { logActivity, type Actor } from '../activity';
import { getRepo } from '../repo';
import { DEVICE_COOKIE, DEVICE_DAYS, cookieFlags, readCookie, signDevice, verifyDevice } from '../session';

export const DEVICES = 'devices';
/** A device that has not checked in for this long is offline. */
export const DEVICE_OFFLINE_AFTER_MS = 90_000;

export interface Device {
  id: string;
  name: string;
  locationCode: string;
  enrolledBy: string;
  enrolledAt: string;
  lastSeenAt?: string | null;
  /** Identifies this kitchen assignment, including a move back to the same kitchen. */
  assignment?: { id: string; at: string; previousHeartbeatAt?: string; silentSince?: string; signal?: { at: string; locationCode: string } };
  /** Last heartbeat details */
  soundOn?: boolean | null;
  visible?: boolean | null;
  battery?: number | null;
  charging?: boolean | null;
  screen?: string | null;
  userAgent?: string | null;
  /** Who is signed in on it right now (PIN session), if anyone */
  signedIn?: string | null;
  revoked?: boolean;
  revokedAt?: string | null;
}

export type DeviceStatus = 'online' | 'offline' | 'never' | 'revoked';

function deviceTime(value: string | null | undefined): number | null {
  if (typeof value !== 'string') return null;
  const at = Date.parse(value);
  return Number.isFinite(at) && new Date(at).toISOString() === value ? at : null;
}

/** Older enrollments initialized lastSeenAt. Only the heartbeat writer also saved both telemetry values. */
export function deviceHeartbeatAt(d: Device, now = Date.now()): string | null {
  const { lastSeenAt, soundOn, visible } = d;
  if (d.revoked || !lastSeenAt || !Object.hasOwn(d, 'soundOn') || !Object.hasOwn(d, 'visible')) return null;
  if ((soundOn !== null && typeof soundOn !== 'boolean') || (visible !== null && typeof visible !== 'boolean')) return null;
  const at = deviceTime(lastSeenAt);
  const assignedAt = deviceTime(d.assignment?.at ?? d.enrolledAt);
  if (at === null || assignedAt === null || at < assignedAt || at > now) return null;
  if (d.assignment && (d.assignment.signal?.at !== lastSeenAt || d.assignment.signal.locationCode !== d.locationCode)) return null;
  return lastSeenAt;
}

/** A newly enrolled tablet gets the existing setup grace while waiting for its first signal. */
export function deviceSilentSince(d: Device, now = Date.now()): number | null {
  const since = deviceTime(deviceHeartbeatAt(d, now) ?? d.assignment?.silentSince ?? d.assignment?.at ?? d.enrolledAt);
  return since !== null && since <= now ? since : null;
}

export function deviceStatus(d: Device, now = Date.now()): DeviceStatus {
  if (d.revoked) return 'revoked';
  const observed = deviceHeartbeatAt(d, now);
  if (observed === null) return 'never';
  return now - Date.parse(observed) <= DEVICE_OFFLINE_AFTER_MS ? 'online' : 'offline';
}

/** Settings and live consumers get the current observation, without the internal assignment history. */
export function deviceForView(d: Device, now = Date.now()) {
  const { assignment: _assignment, userAgent: _userAgent, ...details } = d;
  const lastSeenAt = deviceHeartbeatAt(d, now);
  return {
    ...details, lastSeenAt, status: deviceStatus(d, now),
    ...(lastSeenAt === null ? { soundOn: null, visible: null, battery: null, charging: null, screen: null } : {}),
  };
}

export async function listDevices(opts: { all?: boolean } = {}): Promise<Device[]> {
  return (await getRepo().listDocs<Device>(DEVICES, opts.all ? {} : { limit: 500 })).map((d) => d.data).sort((a, b) => (a.locationCode + a.name).localeCompare(b.locationCode + b.name));
}

export async function getDevice(id: string): Promise<Device | null> {
  return (await getRepo().getDoc<Device>(DEVICES, id))?.data ?? null;
}

function deviceDoc(d: Device) {
  return { id: d.id, key: d.locationCode, at: d.enrolledAt, data: d };
}

export function sameDeviceAssignment(a: Device, b: Device): boolean {
  return a.id === b.id && a.enrolledAt === b.enrolledAt && a.locationCode === b.locationCode && a.assignment?.id === b.assignment?.id;
}

async function changeDevice(expected: Device, change: (current: Device) => Device | null): Promise<Device | null> {
  const repo = getRepo();
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const stored = await repo.getDoc<Device>(DEVICES, expected.id);
    const current = stored?.data;
    if (!current || !sameDeviceAssignment(current, expected)) return null;
    const next = change(current);
    if (!next) return null;
    if (await repo.replaceDocIfUnchanged(DEVICES, deviceDoc(next), current)) return next;
  }
  return null;
}

/** Enrol this browser. Returns the device and the Set-Cookie header value. */
export async function enrollDevice(input: { name: string; locationCode: string }, actor: Actor): Promise<{ device: Device; cookie: string }> {
  const device: Device = {
    id: crypto.randomUUID(), name: input.name.trim().slice(0, 60) || 'Tablette cuisine', locationCode: input.locationCode,
    enrolledBy: actor.name, enrolledAt: new Date().toISOString(), lastSeenAt: null,
  };
  await getRepo().putDocs(DEVICES, [deviceDoc(device)]);
  const token = await signDevice({ d: device.id, l: device.locationCode, exp: Math.floor(Date.now() / 1000) + DEVICE_DAYS * 86400 });
  await logActivity({ actor: actor.name, source: actor.source, kind: 'device', action: 'device_enrolled', status: 'success', locationCode: device.locationCode, summary: `Kitchen tablet "${device.name}" enrolled at ${device.locationCode}` });
  return { device, cookie: `${DEVICE_COOKIE}=${encodeURIComponent(token)}; ${cookieFlags(DEVICE_DAYS * 86400)}` };
}

export async function updateDevice(id: string, patch: Partial<Pick<Device, 'name' | 'locationCode'>>, actor: Actor, expected?: Device): Promise<Device | null> {
  const d = expected ?? await getDevice(id);
  if (!d) return null;
  const next = await changeDevice(d, (current) => {
    if (current.revoked) return null;
    const edited = { ...current, ...(patch.name ? { name: patch.name.trim().slice(0, 60) } : {}) };
    if (!patch.locationCode || patch.locationCode === current.locationCode) return edited;
    const now = Date.now();
    const previousHeartbeatAt = deviceHeartbeatAt(current, now) ?? current.assignment?.previousHeartbeatAt;
    const silentSince = deviceSilentSince(current, now);
    const ongoingSilence = silentSince !== null && now - silentSince > DEVICE_OFFLINE_AFTER_MS;
    return {
      ...edited, locationCode: patch.locationCode, lastSeenAt: null, signedIn: null,
      soundOn: null, visible: null, battery: null, charging: null, screen: null, userAgent: null,
      assignment: {
        id: crypto.randomUUID(), at: new Date(now).toISOString(),
        ...(previousHeartbeatAt ? { previousHeartbeatAt } : {}),
        // Moving a tablet that is already down continues the outage timer without confirming a new signal.
        ...(ongoingSilence ? { silentSince: new Date(silentSince).toISOString() } : {}),
      },
    };
  });
  if (next) await logActivity({ actor: actor.name, source: actor.source, kind: 'device', action: 'device_updated', status: 'success', locationCode: next.locationCode, summary: `Kitchen tablet "${next.name}" updated` });
  return next;
}

export async function revokeDevice(id: string, actor: Actor, expected?: Device): Promise<boolean> {
  const d = expected ?? await getDevice(id);
  if (!d) return false;
  const next = await changeDevice(d, (current) => ({ ...current, revoked: true, revokedAt: new Date().toISOString(), signedIn: null }));
  if (!next) return false;
  await logActivity({ actor: actor.name, source: actor.source, kind: 'device', action: 'device_revoked', status: 'success', locationCode: next.locationCode, summary: `Kitchen tablet "${next.name}" removed — it must be enrolled again` });
  return true;
}

/** The enrolled, non-revoked device this request comes from (signed cookie), or null. */
export async function deviceFromRequest(req: Request): Promise<Device | null> {
  const p = await verifyDevice(readCookie(req.headers.get('cookie'), DEVICE_COOKIE));
  if (!p) return null;
  const d = await getDevice(p.d);
  return d && !d.revoked ? d : null;
}

export function forgetDeviceCookie(): string {
  return `${DEVICE_COOKIE}=; ${cookieFlags(0)}`;
}

export async function heartbeat(d: Device, info: { soundOn?: unknown; visible?: unknown; battery?: unknown; charging?: unknown; screen?: unknown; signedIn?: string | null }, userAgent?: string | null): Promise<Device | null> {
  const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : null);
  const bool = (v: unknown) => (typeof v === 'boolean' ? v : null);
  return changeDevice(d, (current) => {
    if (current.revoked) return null;
    const at = new Date().toISOString();
    return {
      ...current, lastSeenAt: at, soundOn: bool(info.soundOn), visible: bool(info.visible),
      battery: num(info.battery), charging: bool(info.charging),
      screen: typeof info.screen === 'string' ? info.screen.slice(0, 40) : current.screen ?? null,
      signedIn: info.signedIn ?? null, userAgent: userAgent?.slice(0, 160) ?? current.userAgent ?? null,
      ...(current.assignment ? { assignment: { ...current.assignment, signal: { at, locationCode: current.locationCode } } } : {}),
    };
  });
}
