// Only the one-tap link route sets ?error=. A query parameter is untrusted,
// can occur multiple times, and must never supply arbitrary text on the sign-in page.
const LINK_ERRORS = new Set([
  'Lien invalide. / Invalid link.',
  'Ce lien a expiré ou a déjà servi. / This link expired or was already used.',
  'Accès désactivé. / Access removed.',
]);

export function loginLinkError(value: unknown): string | null {
  if (value == null) return null;
  return typeof value === 'string' && LINK_ERRORS.has(value) ? value : 'Lien invalide. / Invalid link.';
}
