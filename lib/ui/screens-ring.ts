// Screens wall: when should the one device that watches every platform screen ring? (docs/ORDER_SCREENS_RESCUE.md, A1)
// Pure, so the console page and the tests share it.
//   - "alert" when a screen that was online drops (offline, signed out, crashed): orders may stop ringing anywhere;
//   - "order" at every refresh while orders wait on an online screen, like a platform tablet that rings until accepted;
//   - nothing otherwise.

import type { T } from '../i18n';

export type RingScreen = { id: string; name: string; status: string; mode?: 'web' | 'android' | null; titleCount?: number | null; foregroundUncertain?: boolean };
export type RingMemory = Record<string, string>;

export interface RingDecision {
  tone: 'order' | 'alert' | null;
  /** Web title counts and active Android notifications, summed across online screens for ringing. */
  waiting: number;
  androidNotifications: number;
  waitingOn: string[];
  /** Screens that were online at the previous refresh and are not anymore. */
  newlyDown: string[];
  /** Status of each screen, to pass back as `prev` next time. */
  memory: RingMemory;
}

export function unknownWebWindow(s: Pick<RingScreen, 'status' | 'mode' | 'foregroundUncertain'>): boolean {
  return s.status === 'online' && s.mode !== 'android' && s.foregroundUncertain === true;
}

export function ringDecision(screens: RingScreen[], prev: RingMemory): RingDecision {
  const memory: RingMemory = {};
  const waitingOn: string[] = [];
  const newlyDown: string[] = [];
  let waiting = 0;
  let androidNotifications = 0;
  for (const s of screens) {
    memory[s.id] = s.status;
    const count = s.titleCount ?? 0;
    if (s.status === 'online' && count > 0 && !unknownWebWindow(s)) {
      waiting += count;
      if (s.mode === 'android') androidNotifications += count;
      waitingOn.push(s.name);
    }
    if (prev[s.id] === 'online' && s.status !== 'online') newlyDown.push(s.name);
  }
  return { tone: newlyDown.length ? 'alert' : waiting > 0 ? 'order' : null, waiting, androidNotifications, waitingOn, newlyDown, memory };
}

export function screenCountLabel(count: number, mode: RingScreen['mode'], t: T): string {
  if (mode === 'android') return count === 1 ? t('1 notification Android', '1 Android notification') : t(`${count} notifications Android`, `${count} Android notifications`);
  return count === 1 ? t('1 commande en attente', '1 order waiting') : t(`${count} commandes en attente`, `${count} orders waiting`);
}

export function wallCountLabel({ waiting, androidNotifications }: RingDecision, t: T): string {
  const orders = waiting - androidNotifications;
  const parts: string[] = [];
  if (orders > 0) parts.push(screenCountLabel(orders, 'web', t));
  if (androidNotifications > 0) parts.push(screenCountLabel(androidNotifications, 'android', t));
  return parts.join(' · ');
}
