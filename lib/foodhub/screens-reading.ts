import type { T } from '../i18n';

/** The relay can be online while the merchant's active window or orders view remains unconfirmed. */
export type WebScreenReading = {
  mode?: 'web' | 'android' | null;
  foregroundUncertain?: boolean;
  orderCountUncertain?: boolean;
};

export function webScreenIssue(screen: WebScreenReading, status: string): 'window_uncertain' | 'orders_unverified' | null {
  if (status !== 'online' || screen.mode === 'android') return null;
  if (screen.foregroundUncertain) return 'window_uncertain';
  return screen.orderCountUncertain ? 'orders_unverified' : null;
}

export function orderViewInstruction(platform: string, t: T): string {
  return platform === 'skip'
    ? t('Consultez les commandes dans l’application Skip Partner Live Orders.', 'Check orders in the Skip Partner Live Orders app.')
    : t('Ouvrez la vue des commandes sur le portail.', 'Open the orders view in the portal.');
}
