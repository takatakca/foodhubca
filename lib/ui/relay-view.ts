/** Relay links rotate on every status poll. Only their configured address belongs in the edit form and assignment key. */
export function relayView(src: string) {
  const plain = { address: src, expiresAt: null };
  try {
    const url = new URL(src);
    const exp = url.searchParams.get('fh_exp');
    if (!exp || !/^\d+$/.test(exp) || !url.searchParams.get('fh_sig')) return plain;
    url.searchParams.delete('fh_exp');
    url.searchParams.delete('fh_sig');
    return { address: url.href, expiresAt: Number(exp) * 1000 };
  } catch { return plain; }
}

/** Keep a mounted frame on the same page during status updates. New windows always use the latest URL. */
export function frameSource(current: string, next: string, now: number) {
  if (current === next) return current;
  const previous = relayView(current);
  const incoming = relayView(next);
  return previous.expiresAt !== null && previous.expiresAt > now && incoming.expiresAt !== null &&
    previous.address === incoming.address ? current : next;
}
