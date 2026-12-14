/** Browser-safe checkout retry classification: no server/runtime dependencies. */
export function checkoutResponseIsAmbiguous(status: number, bodyParsed: boolean, reason: unknown): boolean {
  return !bodyParsed || status >= 500 || reason === 'processing';
}
