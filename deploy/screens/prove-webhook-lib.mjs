// Proof of the screen webhook, end to end, with ONE test order at 0.00 $ (owner's order 2026-12-19: "proof with a
// 0 $ order only, no paid test"). Pure helpers of prove-webhook.mjs, tested in tests/screens-webhook-proof.test.ts.
//
// The test order takes the very path a captured order takes: POST /api/foodhub/screens/orders with the relay's own
// token and the screen's current binding → Food Hub order → Clover order + kitchen ticket. Nothing is sent to Uber
// Eats, DoorDash or Skip, no platform screen needs to be signed in, and no money moves: the only line costs 0.00 $.
// It is one real order in Food Hub and on the Clover register, clearly marked TEST: cancel it in Food Hub afterwards
// (an unpaid Clover order is then removed from the register).
//
// What the relay's token cannot see: whether the screen's kitchen has a store with its Clover register. The check
// says so instead of guessing, and --send always names the restaurant, so nobody sends a test order "somewhere".

export const PROOF_VERSION = 'proof-1.1.0';
export const PROOF_LINE = 'TEST 0 $ - NE PAS PREPARER / DO NOT PREPARE';
export const PROOF_NOTE = 'TEST 0 $ - PREUVE WEBHOOK FOOD HUB - NE PAS PREPARER';

// CLAUDE.md §4: Po Poulet NDG (DoorDash store 27982486) is never touched. Food Hub refuses it too; this tool does not ask.
const NEVER_TOUCHED_STORES = new Set(['27982486']);

const two = (n) => String(n).padStart(2, '0');

/** "T0" + UTC yyMMddHHmm: one code per minute, so a second run in the same minute is a duplicate, never a second order. */
export function proofCode(now = new Date()) {
  return `T0${two(now.getUTCFullYear() % 100)}${two(now.getUTCMonth() + 1)}${two(now.getUTCDate())}${two(now.getUTCHours())}${two(now.getUTCMinutes())}`;
}

/** Why these arguments may not be used, or null. --send always names the restaurant the test order is for. */
export function argsRefusal(args) {
  if (NEVER_TOUCHED_STORES.has(String(args.store ?? '').trim())) return 'this store is never touched from Food Hub: choose another restaurant';
  if (args.send && !args.store && !args.storeName) return '--send needs the restaurant the test order is for: --store <id> or --store-name <brand>';
  return null;
}

/**
 * Command line: [--screen <id>] [--store <platform store id> | --store-name <brand>] [--code <A-Z0-9, 3-30>] [--send].
 * Without --send nothing is created: the readiness check only reads. Inside a screen's agent container the screen is
 * the container's own (defaults.screen = its SCREEN_ID), so nobody types another screen's id by mistake.
 */
export function parseArgs(argv, defaults = {}) {
  const out = { screen: '', store: '', storeName: '', code: '', send: false, help: false };
  const errors = [];
  const list = Array.isArray(argv) ? argv.map(String) : [];
  for (let i = 0; i < list.length; i++) {
    const a = list[i];
    const value = () => { const v = list[++i]; if (v === undefined || v.startsWith('--')) { errors.push(`${a} needs a value`); i--; return ''; } return v.trim(); };
    if (a === '--send') out.send = true;
    else if (a === '--help' || a === '-h') out.help = true;
    else if (a === '--screen') out.screen = value();
    else if (a === '--store') out.store = value();
    else if (a === '--store-name') out.storeName = value();
    else if (a === '--code') out.code = value().toUpperCase();
    else errors.push(`unknown argument: ${a.slice(0, 40)}`);
  }
  if (!out.screen) out.screen = String(defaults.screen ?? '').trim();
  if (!out.help) {
    if (!/^[A-Za-z0-9_-]{1,64}$/.test(out.screen)) errors.push('--screen <id> is required (the screen id shown in Food Hub, e.g. s09)');
    if (out.store.length > 60) errors.push('--store is too long (60 characters at most)');
    if (out.storeName.length > 120) errors.push('--store-name is too long (120 characters at most)');
    if (out.code && !/^[A-Z0-9-]{3,30}$/.test(out.code)) errors.push('--code takes 3 to 30 letters, digits or dashes');
    const refusal = argsRefusal(out);
    if (refusal) errors.push(refusal);
  }
  return errors.length ? { errors } : { args: out };
}

/** The one order the proof sends: a pickup, one line at 0.00 $, tax 0.00 $, marked TEST everywhere a person reads. */
export function proofOrder({ code, store = '', storeName = '', now = new Date() } = {}) {
  return {
    code: code || proofCode(now),
    ...(store ? { storeId: store } : {}),
    ...(storeName ? { storeName } : {}),
    customerName: 'TEST',
    fulfillment: 'pickup',
    note: PROOF_NOTE,
    placedAt: now.toISOString(),
    tax: 0,
    lines: [{ name: PROOF_LINE, quantity: 1, unitPrice: 0 }],
  };
}

const PLATFORM_CHANNEL = { doordash: 'doordash', ubereats: 'uber_eats', skip: 'skip' };

/**
 * Is this screen ready for the proof? From what Food Hub itself answers the relay:
 *   channels   — GET  /api/foodhub/screens/orders   → { status, channels? }
 *   assignment — POST /api/foodhub/screens/heartbeat (empty report, assignmentFor) → { status, assignment?, unknown? }
 * Returns { ready, checks: [{ ok, fr }], bindingRevision, platform }. Every refusal says what to do next.
 */
export function readiness({ screen, channels, heartbeat }) {
  const checks = [];
  const add = (ok, fr) => { checks.push({ ok, fr }); return ok; };
  const hubUp = add(heartbeat.status !== 0 || channels.status !== 0, heartbeat.status !== 0 || channels.status !== 0
    ? 'Food Hub répond.' : 'Food Hub ne répond pas (FOODHUB_URL, réseau, pare-feu).');
  if (!hubUp) return { ready: false, checks, bindingRevision: null, platform: null };
  const authorized = add(heartbeat.status !== 401 && heartbeat.status !== 503, heartbeat.status === 401
    ? 'Jeton refusé : FOODHUB_SCREENS_AGENT_TOKEN doit être le même ici et dans Food Hub (Coolify).'
    : heartbeat.status === 503 ? 'Le relais est éteint dans Food Hub : FOODHUB_SCREENS_AGENT_TOKEN n’y est pas posé.' : 'Jeton du relais accepté.');
  if (!authorized) return { ready: false, checks, bindingRevision: null, platform: null };
  const assignment = heartbeat.status === 200 ? heartbeat.assignment ?? null : null;
  const known = add(Boolean(assignment) && assignment.id === screen, assignment && assignment.id === screen
    ? `Écran ${screen} connu de Food Hub (plateforme : ${assignment.platform}).`
    : `Écran ${screen} inconnu de Food Hub : Magasins → Écrans des plateformes.`);
  if (!known) return { ready: false, checks, bindingRevision: null, platform: null };
  const platform = assignment.platform;
  const channel = PLATFORM_CHANNEL[platform] ?? null;
  const allowed = Array.isArray(channels.channels) ? channels.channels : [];
  const captureOn = add(Boolean(channel) && allowed.includes(channel), channel && allowed.includes(channel)
    ? `Capture autorisée pour ${platform} (FOODHUB_SCREEN_CAPTURE_CHANNELS).`
    : `Capture éteinte pour ${platform} : ajouter « ${platform} » à FOODHUB_SCREEN_CAPTURE_CHANNELS dans Coolify (décision du propriétaire), puis redéployer Food Hub.`);
  const revision = typeof assignment.bindingRevision === 'string' && /^[a-f0-9]{64}$/.test(assignment.bindingRevision) ? assignment.bindingRevision : null;
  const bound = add(Boolean(revision), revision
    ? 'Affectation de l’écran confirmée et lisible.'
    : 'Affectation en attente : dans Écrans des plateformes, donner à l’écran sa cuisine et ses magasins, puis « Confirmer le restaurant affiché ».');
  return { ready: captureOn && bound, checks, bindingRevision: revision, platform };
}

/**
 * What Food Hub answered for the test order, in one sentence and an outcome:
 *   proved    — entered AND in Clover;   partial — entered, not in Clover;
 *   duplicate — this code was already entered (run again in a minute, or pass --code);
 *   kept      — Food Hub could not place it (reason said);   refused — the request itself was refused.
 */
export function describeResult({ status, body }) {
  // No answer is not a refusal: the order may exist. The caller says how to find out without creating a second one.
  if (status === 0) return { outcome: 'unknown', fr: 'Pas de réponse de Food Hub à l’envoi (délai dépassé ou coupure).' };
  if (status !== 200 || !body || body.ok !== true || !Array.isArray(body.results) || body.results.length !== 1) {
    const why = body && typeof body.error === 'string' ? body.error.slice(0, 300) : `HTTP ${status}`;
    return { outcome: 'refused', fr: `Food Hub a refusé l’envoi : ${why}` };
  }
  const r = body.results[0] ?? {};
  const code = typeof r.code === 'string' ? r.code : '?';
  if (r.status === 'entered' && r.inClover === true) return { outcome: 'proved', orderId: r.orderId, fr: `PROUVÉ : commande test ${code} entrée dans Food Hub (${r.orderId}) ET dans Clover. Vérifier le billet à l’imprimante de cuisine et la sonnerie, puis ANNULER la commande dans Food Hub.` };
  if (r.status === 'entered') return { outcome: 'partial', orderId: r.orderId, fr: `PARTIEL : commande test ${code} entrée dans Food Hub (${r.orderId}) mais PAS dans Clover. Ouvrir la commande dans Food Hub pour lire la raison donnée par Clover.` };
  if (r.status === 'duplicate') return { outcome: 'duplicate', fr: `Déjà envoyée : la commande ${code} existe déjà. Aucune deuxième commande n’a été créée. Relancer dans une minute ou passer --code.` };
  if (r.status === 'kept') return { outcome: 'kept', fr: `NON PLACÉE : ${String(r.reason ?? 'raison non donnée').slice(0, 300)} Aucune commande n’a été créée, rien dans Clover. L’essai est gardé sous Réglages → Plateformes → « Messages illisibles gardés ».` };
  return { outcome: 'refused', fr: `Réponse non reconnue de Food Hub pour ${code}.` };
}

export const EXIT = Object.freeze({ proved: 0, ready: 0, 'not-ready': 2, partial: 3, kept: 3, duplicate: 4, refused: 5, unknown: 6, usage: 64 });

/**
 * Runs the check, and the send when asked. `request(method, path, body?)` → { status, body } (status 0 = no answer).
 * Returns { exit, lines } for the caller to print. Never prints or returns the token.
 */
export async function runProof({ args, request, now = new Date() }) {
  const lines = [];
  const refusal = argsRefusal(args);
  if (refusal) return { exit: EXIT.usage, lines: [refusal], outcome: 'usage' };
  const [channels, heartbeat] = await Promise.all([
    request('GET', '/api/foodhub/screens/orders'),
    request('POST', '/api/foodhub/screens/heartbeat', { version: PROOF_VERSION, assignmentFor: args.screen, screens: [] }),
  ]);
  const state = readiness({ screen: args.screen, channels: { status: channels.status, channels: channels.body?.channels },
    heartbeat: { status: heartbeat.status, assignment: heartbeat.body?.assignment, unknown: heartbeat.body?.unknown } });
  for (const c of state.checks) lines.push(`${c.ok ? 'OK ' : 'NON'}  ${c.fr}`);
  if (!state.ready) { lines.push('Pas prêt : rien n’a été envoyé.'); return { exit: EXIT['not-ready'], lines, outcome: 'not-ready' }; }
  if (!args.send) {
    lines.push(`À VÉRIFIER dans Food Hub, ce contrôle ne le voit pas : la cuisine de l’écran a au moins un magasin ${state.platform} branché à sa caisse Clover (Magasins → Écrans des plateformes). Sans magasin, --send ne crée aucune commande.`);
    lines.push('Prêt côté relais. Rien n’a été envoyé (contrôle seulement). Pour envoyer UNE commande test à 0,00 $ : relancer avec --send et le restaurant (--store-name ou --store).');
    return { exit: EXIT.ready, lines, outcome: 'ready' };
  }
  const order = proofOrder({ code: args.code, store: args.store, storeName: args.storeName, now });
  lines.push(`Envoi de la commande test ${order.code} à 0,00 $ par l’écran ${args.screen}…`);
  const sent = await request('POST', '/api/foodhub/screens/orders', { screenId: args.screen, bindingRevision: state.bindingRevision, orders: [order] });
  const said = describeResult(sent);
  lines.push(said.fr);
  // The same code is never entered twice: asking again with it tells whether the first try went through.
  if (said.outcome === 'unknown') lines.push(`La commande test ${order.code} a peut-être été créée. Attendre une minute, regarder les commandes dans Food Hub, puis relancer AVEC LE MÊME NUMÉRO : --code ${order.code} --send. « Déjà envoyée » = elle existe ; sinon elle est créée cette fois, jamais deux fois.`);
  return { exit: EXIT[said.outcome], lines, outcome: said.outcome, orderId: said.orderId, code: order.code };
}

export const USAGE = [
  'Preuve du webhook des écrans avec UNE commande test à 0,00 $ (aucun paiement, aucune plateforme appelée).',
  '',
  '  node prove-webhook.mjs --screen s09                              contrôle seulement, rien n’est créé',
  '  node prove-webhook.mjs --screen s09 --store-name "PPP Pizzeria" --send   envoie la commande test',
  '',
  '  --screen <id>         l’écran, tel que Food Hub le nomme (s01, s09…) ; dans le conteneur de l’agent d’un écran,',
  '                        c’est le sien par défaut (SCREEN_ID)',
  '  --store-name <nom>    le restaurant (marque) de la commande test : requis avec --send, ou bien',
  '  --store <id>          son numéro de magasin sur la plateforme',
  '  --code <CODE>         numéro de commande à utiliser (par défaut : T0 + date et heure UTC)',
  '  --send                envoie la commande ; sans lui, le script ne fait que lire',
  '',
  'Codes de sortie : 0 prêt ou prouvé · 2 pas prêt · 3 partiel ou non placée · 4 déjà envoyée · 5 refusé · 6 sans réponse.',
  '',
  'Variables lues (les mêmes que le relais, jamais affichées) : FOODHUB_URL, FOODHUB_SCREENS_AGENT_TOKEN, SCREEN_ID.',
  'Après une preuve : ANNULER la commande test dans Food Hub ; elle est alors retirée de la caisse Clover.',
].join('\n');
