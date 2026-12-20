// Read-only relay preflight by default. Explicit --send is for an isolated Food Hub test instance
// with Clover sandbox and payment recording off. It creates an order and requests a test print.
// A matched result is Food Hub's acknowledgement, never a provider capture or independent POS readback.

export const PROOF_VERSION = 'proof-1.3.0';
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
    const own = String(defaults.screen ?? '').trim();
    if (out.send && own && own !== out.screen) errors.push('--send must use the agent’s SCREEN_ID');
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
export function readiness({ screen, channels, heartbeat, send = false }) {
  const checks = [];
  const add = (ok, fr) => { checks.push({ ok, fr }); return ok; };
  const hubUp = add(heartbeat.status !== 0 || channels.status !== 0, heartbeat.status !== 0 || channels.status !== 0
    ? 'Food Hub répond.' : 'Food Hub ne répond pas (FOODHUB_URL, réseau, pare-feu).');
  if (!hubUp) return { ready: false, checks, bindingRevision: null, platform: null };
  const complete = heartbeat.status === 200 && channels.status === 200 && heartbeat.valid !== false && channels.valid !== false;
  const authorized = add(complete, heartbeat.status === 401 || channels.status === 401
    ? 'Jeton refusé : FOODHUB_SCREENS_AGENT_TOKEN doit être le même ici et dans Food Hub (Coolify).'
    : heartbeat.status === 503 ? 'Le relais est éteint dans Food Hub : FOODHUB_SCREENS_AGENT_TOKEN n’y est pas posé.' : complete
      ? 'Jeton du relais accepté.' : 'Réponse de contrôle incomplète ou refusée. Vérifier les deux routes du relais.');
  if (!authorized) return { ready: false, checks, bindingRevision: null, platform: null };
  const assignment = heartbeat.unknown?.includes?.(screen) ? null : heartbeat.assignment ?? null;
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
  const mapped = add(assignment.proof?.mapped === true, assignment.proof?.mapped === true
    ? 'Magasins affectés à une même caisse explicite.'
    : 'Aucune caisse unique confirmée pour les magasins de cet écran. Vérifier les affectations et la version de Food Hub.');
  const sandbox = assignment.proof?.sandbox === true;
  if (send) add(sandbox, sandbox ? 'Clover en environnement de test, enregistrement des paiements désactivé.'
    : 'Envoi interdit. Utiliser uniquement une instance en mémoire isolée, reprises automatiques désactivées, avec Clover en environnement de test et enregistrement des paiements désactivé.');
  return { ready: captureOn && bound && mapped && (!send || sandbox), checks, bindingRevision: revision, platform };
}

/** A timeout, server failure or contradictory receipt may follow a committed write. */
export function describeResult({ status, body }, expectedCode) {
  const unknown = { outcome: 'unknown', fr: 'Réponse absente, incomplète ou sans correspondance avec la commande test.' };
  if (body?.partial || (body?.ok === false && body.results !== undefined) || (body?.ok === true && body.error !== undefined)) return unknown;
  if (status >= 400 && status < 500 && status !== 408 && body?.ok === false) {
    const why = status === 409 && body.error?.startsWith?.('Missing or stale capture binding.')
      ? 'Missing or stale capture binding.' : `HTTP ${status}`;
    return { outcome: 'refused', fr: `Food Hub a refusé l’envoi : ${why}` };
  }
  if (status !== 200 || body?.ok !== true || body.partial || !Array.isArray(body.results) || body.results.length !== 1) return unknown;
  const r = body.results[0];
  if (typeof expectedCode !== 'string' || !expectedCode.trim() || r?.code !== expectedCode) return unknown;
  if (r.error !== undefined || (r.status !== 'entered' && (r.inClover !== undefined || r.orderId !== undefined))) return unknown;
  if (r.status === 'duplicate') return { outcome: 'duplicate', fr: `Déjà envoyée : vérifier la commande ${expectedCode} dans Food Hub et Clover avant toute autre action.` };
  if (r.status === 'kept') return { outcome: 'kept', fr: 'NON PLACÉE : consulter Réglages → Plateformes → « Messages illisibles gardés ».' };
  if (r.status !== 'entered' || typeof r.orderId !== 'string' || !r.orderId.trim() || typeof r.inClover !== 'boolean') return unknown;
  if (!r.inClover) return { outcome: 'partial', orderId: r.orderId, fr: `PARTIEL : commande test ${expectedCode} entrée dans Food Hub sans confirmation Clover.` };
  return { outcome: 'proved', orderId: r.orderId, fr: `PROUVÉ côté webhook : Food Hub confirme la commande test ${expectedCode} et indique un reçu Clover. Vérifier séparément la caisse de test et le billet.` };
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
    request('POST', '/api/foodhub/screens/heartbeat', { version: PROOF_VERSION, proof: true, assignmentFor: args.screen, screens: [] }),
  ]);
  const complete = (body) => body?.ok === true && !body.partial && body.error === undefined;
  const state = readiness({ screen: args.screen, send: args.send,
    channels: { status: channels.status, valid: complete(channels.body), channels: channels.body?.channels },
    heartbeat: { status: heartbeat.status, valid: complete(heartbeat.body) && Array.isArray(heartbeat.body.unknown),
      assignment: heartbeat.body?.assignment, unknown: heartbeat.body?.unknown } });
  for (const c of state.checks) lines.push(`${c.ok ? 'OK ' : 'NON'}  ${c.fr}`);
  if (!state.ready) { lines.push('Pas prêt : rien n’a été envoyé.'); return { exit: EXIT['not-ready'], lines, outcome: 'not-ready' }; }
  if (!args.send) {
    lines.push('À VÉRIFIER dans Food Hub et sur la plateforme : restaurant affiché, session, lecture et caisse attendue. Aucun envoi effectué.');
    return { exit: EXIT.ready, lines, outcome: 'ready' };
  }
  const order = proofOrder({ code: args.code, store: args.store, storeName: args.storeName, now });
  lines.push(`Envoi de la commande test ${order.code} à 0,00 $ par l’écran ${args.screen}…`);
  const sent = await request('POST', '/api/foodhub/screens/orders', { proof: true, screenId: args.screen, bindingRevision: state.bindingRevision, proofOrder: order });
  const said = describeResult(sent, order.code);
  lines.push(said.fr);
  if (said.outcome === 'unknown') lines.push(`Rechercher la commande ${order.code} dans Food Hub et Clover. Ne pas renvoyer avant rapprochement.`);
  return { exit: EXIT[said.outcome], lines, outcome: said.outcome, orderId: said.orderId, code: order.code };
}

export const USAGE = [
  'Contrôle en lecture seule. Envoi réservé à une instance en mémoire isolée, reprises automatiques désactivées, avec Clover sandbox et enregistrement des paiements désactivé.',
  '',
  '  node prove-webhook.mjs --screen s09                              contrôle seulement, rien n’est créé',
  '  node prove-webhook.mjs --screen s09 --store-name "Marque Test" --send   en environnement de test uniquement',
  '',
  '  --screen <id>         l’écran, tel que Food Hub le nomme (s01, s09…) ; dans le conteneur de l’agent d’un écran,',
  '                        c’est le sien par défaut (SCREEN_ID)',
  '  --store-name <nom>    le restaurant (marque) de la commande test : requis avec --send, ou bien',
  '  --store <id>          son numéro de magasin sur la plateforme',
  '  --code <CODE>         numéro de commande à utiliser (par défaut : T0 + date et heure UTC)',
  '  --send                envoie la commande ; sans lui, le script ne fait que lire',
  '',
  'Codes de sortie : 0 prêt ou prouvé · 2 pas prêt · 3 partiel ou non placée · 4 déjà envoyée · 5 refusé · 6 résultat incertain.',
  '',
  'Variables lues (les mêmes que le relais, jamais affichées) : FOODHUB_URL, FOODHUB_SCREENS_AGENT_TOKEN, SCREEN_ID.',
  'Vérifier séparément la commande et le billet dans l’environnement de test.',
].join('\n');
