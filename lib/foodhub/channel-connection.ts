// What is really connected for one platform, from facts only (Settings → Platforms & Clover):
//   1. the keys Food Hub sends with        (the adapter's readiness: which setting is missing, by name)
//   2. the secret that checks its webhooks (without it every order the platform sends is refused with 401)
//   3. the live switch                     (LIVE_CONNECTORS_GLOBAL_ENABLED)
//   4. the stores linked to a kitchen      (an order for a store that is not linked cannot be routed)
//   5. the last order received             (the only proof that the platform reaches Food Hub)
// and the one next step. "Live" is said only when all five hold: keys alone never read as connected.
// Pure module (no Node imports): the API route gathers the facts, tests feed them directly.
import type { ChannelKey } from './types';

export type ConnectionState =
  | 'live'               // sends, checks webhooks, has stores, and an order arrived in the last 7 days
  | 'quiet'              // same, but no order in the last 7 days
  | 'no_order_yet'       // everything set, no order has ever arrived
  | 'no_store'           // keys fine, no store linked to a kitchen
  | 'cannot_receive'     // keys fine, but the webhook secret is missing: every order sent would be refused
  | 'not_live'           // keys fine, live switch off
  | 'blocked'            // keys present, outbound still blocked for another reason (see the note)
  | 'receiving_only'     // orders arrive by another path; Food Hub's own connection is not set up
  | 'needs_setup'        // keys missing, nothing arrives
  | 'via_clover'         // linked through Clover, and Clover is connected
  | 'via_clover_no_clover' // marked "through Clover" but Clover is not connected: nothing can be read
  | 'inbound_only'       // Too Good To Go: reception only
  | 'optional';          // Too Good To Go: not set up, nothing required

export type ConnectionTone = 'go' | 'info' | 'wait' | 'stop' | 'neutral';
export interface ConnectionCheck { key: 'keys' | 'inbound' | 'live' | 'stores' | 'orders' | 'clover'; ok: boolean; en: string; fr: string }
export interface ChannelConnection {
  state: ConnectionState;
  tone: ConnectionTone;
  labelEn: string; labelFr: string;
  checks: ConnectionCheck[];
  /** The one thing to do next, or null when nothing is left to do. */
  nextEn: string | null; nextFr: string | null;
}

export interface ConnectionFacts {
  channel: ChannelKey;
  /** The platform's name as the console shows it. */
  label: string;
  configured: boolean;
  canSend: boolean;
  /** Names of the settings the adapter still needs. */
  missing: string[];
  viaClover?: boolean;
  liveEnabled: boolean;
  /** Names of the settings without which the platform's webhooks cannot be checked (empty = they can). */
  inboundMissing: string[];
  /** Stores of this platform linked to a kitchen (that the viewer may see). */
  stores: number;
  lastOrderAt: string | null;
  /** An order arrived in the last 7 days. */
  receiving: boolean;
  cloverConfigured: boolean;
}

/** One of these must be set for Food Hub to accept the platform's order webhook (the adapters' verifyWebhook). */
const INBOUND_KEYS: Record<ChannelKey, string[]> = {
  uber_eats: ['UBER_WEBHOOK_SIGNING_KEY', 'UBER_WEBHOOK_SIGNING_KEY_2', 'UBER_CLIENT_SECRET'],
  doordash: ['DOORDASH_WEBHOOK_SECRET'],
  skip: ['SKIP_WEBHOOK_HMAC_SECRET', 'SKIP_WEBHOOK_API_KEY'],
  tgtg: ['TGTG_WEBHOOK_SECRET'],
};

/** The setting to add so the platform's webhooks can be checked; empty when one is already set. Names only. */
export function inboundSecretMissing(channel: ChannelKey, env: Record<string, string | undefined> = process.env): string[] {
  const keys = INBOUND_KEYS[channel];
  return keys.some((k) => Boolean(env[k])) ? [] : [keys[0]];
}

const list = (names: string[]) => names.join(', ');

export function channelConnection(f: ConnectionFacts): ChannelConnection {
  const { label } = f;
  const done = (state: ConnectionState, tone: ConnectionTone, labelEn: string, labelFr: string, checks: ConnectionCheck[], next: [string, string] | null): ChannelConnection =>
    ({ state, tone, labelEn, labelFr, checks, nextEn: next?.[0] ?? null, nextFr: next?.[1] ?? null });

  const orders: ConnectionCheck = f.lastOrderAt
    ? { key: 'orders', ok: f.receiving, en: f.receiving ? 'An order arrived in the last 7 days.' : 'No order in the last 7 days.', fr: f.receiving ? 'Une commande est arrivée dans les 7 derniers jours.' : 'Aucune commande dans les 7 derniers jours.' }
    : { key: 'orders', ok: false, en: 'No order received yet.', fr: 'Aucune commande reçue pour l’instant.' };

  // Linked through Clover: Food Hub has no connection of its own; everything depends on Clover being connected.
  if (f.viaClover) {
    const clover: ConnectionCheck = f.cloverConfigured
      ? { key: 'clover', ok: true, en: 'Clover is connected: Food Hub reads these orders from Clover.', fr: 'Clover est branché : Food Hub lit ces commandes dans Clover.' }
      : { key: 'clover', ok: false, en: 'Clover is not connected: Food Hub cannot read these orders.', fr: 'Clover n’est pas branché : Food Hub ne peut pas lire ces commandes.' };
    if (!f.cloverConfigured) {
      return done('via_clover_no_clover', 'stop', 'Through Clover · Clover not connected', 'Par Clover · Clover pas branché', [clover, orders],
        ['Connect Clover first (Clover section above).', 'Branchez d’abord Clover (section Clover plus haut).']);
    }
    return done('via_clover', 'info', 'Linked through Clover', 'Relié par Clover', [clover, orders],
      f.lastOrderAt ? null : [`Nothing to set here. ${label} orders show after the next Clover sync that finds one.`, `Rien à régler ici. Les commandes ${label} apparaissent à la prochaine synchro Clover qui en trouve.`]);
  }

  // Too Good To Go: reception only, and optional.
  if (f.channel === 'tgtg') {
    return f.configured
      ? done('inbound_only', 'info', 'Inbound only', 'Réception seulement', [orders], null)
      : done('optional', 'neutral', 'Optional', 'Optionnel', [orders], null);
  }

  const keys: ConnectionCheck = f.configured
    ? { key: 'keys', ok: true, en: `${label} API keys are set.`, fr: `Les clés d’API ${label} sont présentes.` }
    : { key: 'keys', ok: false, en: `Missing ${label} API keys: ${list(f.missing)}.`, fr: `Clés d’API ${label} manquantes : ${list(f.missing)}.` };
  const inboundOk = f.inboundMissing.length === 0;
  const inbound: ConnectionCheck = inboundOk
    ? { key: 'inbound', ok: true, en: 'Webhook secret set: incoming orders can be checked.', fr: 'Secret du webhook présent : les commandes entrantes peuvent être vérifiées.' }
    : { key: 'inbound', ok: false, en: `Webhook secret missing (${list(f.inboundMissing)}): every order ${label} sends is refused.`, fr: `Secret du webhook manquant (${list(f.inboundMissing)}) : chaque commande envoyée par ${label} est refusée.` };
  const live: ConnectionCheck = f.liveEnabled
    ? { key: 'live', ok: true, en: 'Live switch on: Food Hub may send to the platform.', fr: 'Interrupteur en direct activé : Food Hub peut envoyer à la plateforme.' }
    : { key: 'live', ok: false, en: 'Live switch off (LIVE_CONNECTORS_GLOBAL_ENABLED): nothing is sent to the platform.', fr: 'Interrupteur en direct éteint (LIVE_CONNECTORS_GLOBAL_ENABLED) : rien n’est envoyé à la plateforme.' };
  const stores: ConnectionCheck = f.stores > 0
    ? { key: 'stores', ok: true, en: `${f.stores} store${f.stores > 1 ? 's' : ''} linked to a kitchen.`, fr: `${f.stores} magasin${f.stores > 1 ? 's' : ''} relié${f.stores > 1 ? 's' : ''} à une cuisine.` }
    : { key: 'stores', ok: false, en: 'No store linked to a kitchen.', fr: 'Aucun magasin relié à une cuisine.' };
  const checks = [keys, inbound, live, stores, orders];

  const addKeys: [string, string] = [
    `Add ${list(f.missing)} in the hosting settings (environment variables), then redeploy.`,
    `Ajoutez ${list(f.missing)} dans les réglages de l’hébergeur (variables d’environnement), puis redéployez.`,
  ];
  if (!f.configured) {
    return f.receiving
      ? done('receiving_only', 'info', 'Receiving orders · sending not connected', 'Reçoit des commandes · envoi à brancher', checks, addKeys)
      : done('needs_setup', 'stop', 'Needs setup', 'À configurer', checks, addKeys);
  }
  if (!inboundOk) {
    return done('cannot_receive', 'stop', 'Cannot receive orders', 'Ne peut pas recevoir de commandes', checks, [
      `Restart Food Hub: it creates ${list(f.inboundMissing)} at start-up when the database answers. Then give the value to ${label} (shown below).`,
      `Redémarrez Food Hub : il crée ${list(f.inboundMissing)} au démarrage quand la base de données répond. Donnez ensuite la valeur à ${label} (affichée plus bas).`,
    ]);
  }
  if (!f.liveEnabled) {
    return done('not_live', 'wait', 'Ready, not live', 'Prêt, pas en direct', checks, [
      'Set LIVE_CONNECTORS_GLOBAL_ENABLED=true in the hosting settings, then redeploy.',
      'Mettez LIVE_CONNECTORS_GLOBAL_ENABLED=true dans les réglages de l’hébergeur, puis redéployez.',
    ]);
  }
  if (!f.canSend) {
    return done('blocked', 'wait', 'Keys set, sending blocked', 'Clés présentes, envoi bloqué', checks, ['See the note above.', 'Voir la note ci-dessus.']);
  }
  if (f.stores === 0) {
    return done('no_store', 'wait', 'Keys ready · no store linked', 'Clés prêtes · aucun magasin relié', checks, f.channel === 'uber_eats'
      ? ['Open Store connections and click “Connect Uber Eats”.', 'Ouvrez Branchement des magasins et cliquez « Brancher Uber Eats ».']
      : [`Open Store connections and click “Add a store” for each ${label} store, with its kitchen.`, `Ouvrez Branchement des magasins et cliquez « Ajouter un magasin » pour chaque magasin ${label}, avec sa cuisine.`]);
  }
  if (!f.lastOrderAt) {
    return done('no_order_yet', 'info', 'Ready · no order received yet', 'Prêt · aucune commande reçue', checks, [
      `Give ${label} the webhook address and the secret below, then check that the next order shows here.`,
      `Donnez à ${label} l’adresse webhook et le secret ci-dessous, puis vérifiez que la prochaine commande apparaît ici.`,
    ]);
  }
  if (!f.receiving) {
    return done('quiet', 'info', 'Live · no order in 7 days', 'En direct · aucune commande depuis 7 jours', checks, [
      `If ${label} orders are expected, check the webhook inbox below and the store’s status at ${label}.`,
      `Si des commandes ${label} sont attendues, vérifiez la boîte de réception plus bas et l’état du magasin chez ${label}.`,
    ]);
  }
  return done('live', 'go', 'Live', 'En direct', checks, null);
}
