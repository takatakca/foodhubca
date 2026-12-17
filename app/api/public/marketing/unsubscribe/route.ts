// Public one-click opt-out. The signed token in the link is the credential (lib/foodhub/marketing/unsubscribe.ts).
// GET (the link in the message) and POST (RFC 8058 one-click) both opt the customer out; the page says so in FR + EN.
import { unsubscribeByToken } from '@/lib/foodhub/marketing/unsubscribe';

export const dynamic = 'force-dynamic';

const page = (ok: boolean) => `<!doctype html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${ok ? 'Désabonné / Unsubscribed' : 'Lien invalide / Invalid link'}</title></head><body style="font-family:system-ui,sans-serif;max-width:32rem;margin:4rem auto;padding:0 1rem"><h1>${ok ? 'Vous êtes désabonné' : 'Lien invalide'}</h1><p>${ok ? 'Vous ne recevrez plus de messages promotionnels de notre part.' : 'Ce lien de désabonnement est invalide.'}</p><h1>${ok ? 'You are unsubscribed' : 'Invalid link'}</h1><p>${ok ? 'You will no longer receive promotional messages from us.' : 'This unsubscribe link is not valid.'}</p></body></html>`;

async function handle(req: Request): Promise<Response> {
  const token = new URL(req.url).searchParams.get('t');
  const ok = await unsubscribeByToken(token);
  return new Response(page(ok), { status: ok ? 200 : 400, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' } });
}

export const GET = handle;
export const POST = handle;
