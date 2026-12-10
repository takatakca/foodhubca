// What Stores → Platform screens says about automatic capture for one screen (lib/foodhub/screen-capture.ts).
// Only what Food Hub knows: the owner's switch, the relay agent's own report, and the last order capture really entered.
import type { T } from '../i18n';

export type CaptureState = 'on' | 'waiting_reader' | 'off';
export interface ScreenCapture {
  state: CaptureState;
  last: { at: string; code: string; orderId: string; inClover: boolean } | null;
}

export const captureTone = (state: CaptureState): 'go' | 'wait' | 'neutral' => (state === 'on' ? 'go' : state === 'waiting_reader' ? 'wait' : 'neutral');

/** Short label, for a badge. */
export function captureLabel(state: CaptureState, t: T): string {
  if (state === 'on') return t('Capture activée', 'Capture on');
  if (state === 'waiting_reader') return t('Capture permise, lecteur arrêté', 'Capture allowed, reader stopped');
  return t('Capture désactivée', 'Capture off');
}

/** The full sentence: why it is on or off, and what turns it on. */
export function captureExplanation(state: CaptureState, t: T): string {
  if (state === 'on') {
    return t('Capture automatique activée : les commandes que cet écran charge entrent dans Clover, une seule fois.',
      'Automatic capture on: the orders this screen loads are entered in Clover, once.');
  }
  if (state === 'waiting_reader') {
    return t('Food Hub permet la capture pour cette plateforme, mais le lecteur de cet écran ne tourne pas : aucune règle sur le serveur relais, agent trop ancien ou relais sans signal. Rien n’est capté.',
      'Food Hub allows capture for this platform, but this screen’s reader is not running: no rule on the relay host, an older agent, or no relay signal. Nothing is captured.');
  }
  return t('Capture automatique désactivée pour cette plateforme. Les commandes de cet écran s’entrent à la main (« Entrer dans Clover »).',
    'Automatic capture is off for this platform. This screen’s orders are entered by hand (“Enter in Clover”).');
}

/** The last order the capture entered from this screen, or that there is none. `when` is the relative time, already worded. */
export function captureLastText(last: ScreenCapture['last'], t: T, when: string): string {
  if (!last) return t('Aucune commande captée sur cet écran.', 'No order captured from this screen.');
  const tail = last.inClover ? '' : t(' · PAS dans Clover', ' · NOT in Clover');
  return `${t('Dernière commande captée', 'Last captured order')} : #${last.code} · ${when}${tail}`;
}
