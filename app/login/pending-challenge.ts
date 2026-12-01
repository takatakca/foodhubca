// This tab needs only the opaque challenge reference to submit a code after a reload.
const key = 'foodhub.pending-sign-in';
const entryKey = 'foodhubPendingChallengeId';

export interface PendingChallenge {
  challengeId: string;
  channel: 'email' | 'sms';
  expiresAt: string;
}

function usable(value: Partial<PendingChallenge> | null): value is PendingChallenge {
  return Boolean(value && typeof value.challengeId === 'string'
    && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value.challengeId)
    && (value.channel === 'email' || value.channel === 'sms')
    && typeof value.expiresAt === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value.expiresAt)
    && Date.parse(value.expiresAt) > Date.now());
}

export function forgetChallenge() {
  try {
    sessionStorage.removeItem(key);
    if (history.state?.[entryKey]) {
      const state = { ...history.state };
      delete state[entryKey];
      history.replaceState(state, '');
    }
  } catch { /* Sign-in also works with storage disabled. */ }
}

export function rememberChallenge(value: PendingChallenge) {
  if (!usable(value)) { forgetChallenge(); return; }
  const { challengeId, channel, expiresAt } = value;
  try {
    // Bind to this browser history entry without retaining the requested destination.
    history.replaceState({ ...history.state, [entryKey]: challengeId }, '');
    sessionStorage.setItem(key, JSON.stringify({ challengeId, channel, expiresAt }));
  } catch { /* The current form stays usable. */ }
}

export function readChallenge(): PendingChallenge | null {
  try {
    const value = JSON.parse(sessionStorage.getItem(key) || 'null');
    if (usable(value) && Object.keys(value).length === 3) {
      if (history.state?.[entryKey] !== value.challengeId) return null;
      return { challengeId: value.challengeId, channel: value.channel, expiresAt: value.expiresAt };
    }
  } catch { /* Unavailable or invalid tab storage. */ }
  forgetChallenge();
  return null;
}
