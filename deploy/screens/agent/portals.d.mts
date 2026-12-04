export const PORTAL_ENTRY: Readonly<Record<'ubereats' | 'doordash' | 'skip', string>>;
export function currentPortalEntry(platform: string | null, url: string): string;
export function isWebOrderView(url: string | null | undefined, title: string | null | undefined): boolean;
