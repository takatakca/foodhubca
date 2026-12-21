// Watchtower — the background supervisor. It watches orders, stores, tablets, Clover and the platforms,
// opens an incident when something goes wrong, and escalates until a person handles it:
//   on screen (beep) → SMS to the manager on duty → phone call → the owner.
// It never accepts, cancels, refunds or changes anything by itself (AI = supervisor only).

export const WATCH_BACKGROUND_COMPLETION_KEY = 'watch:last-background-completion';

export interface WatchBackgroundCompletion {
  at: string;
  trigger: 'timer' | 'cron';
}

export type IncidentKind =
  | 'order_unaccepted'   // a new order is waiting and the platform deadline is coming
  | 'order_unseen'       // auto-accepted, but nobody looked at the kitchen screen
  | 'order_late'         // past its ready-by time and not ready
  | 'courier_waiting'    // the courier is at the counter, the food is not ready
  | 'pos_failed'         // Clover receipt has not been confirmed
  | 'store_unmapped'     // an order came from a platform store nobody mapped (held: not accepted by itself)
  | 'store_offline'      // paused / closed by the platform during opening hours
  | 'store_deactivated'  // deactivated by the platform
  | 'device_offline'     // kitchen tablet off / no Wi-Fi during opening hours
  | 'device_muted'       // kitchen tablet sound off or screen hidden
  | 'screen_down'        // a platform order screen (relay host) is offline or asks to sign in again
  | 'screen_waiting'     // orders wait on a platform order screen and nobody has answered them
  | 'cancel_spike'       // several cancellations in the last hour at one location
  | 'sync_stale'         // store statuses not refreshed
  | 'platform_auth_failed' // provider refused an OAuth scope or credential
  | 'webhook_unreadable' // a platform sent something Food Hub could not read
  | 'menu_failed'        // a menu / 86 / pause did not reach a platform
  | 'payout_gap'         // money to recover from the platforms
  | 'customer_issue'     // cancelled by the customer, missing item reported…
  | 'platform_silent'    // no newer local order activity during scheduled hours
  | 'mev_pending';       // a sale Takatak MEV has not recorded (no invoice yet: due right after payment) or a copy waiting

export type Severity = 'critical' | 'warning' | 'info';
export type IncidentStatus = 'open' | 'acknowledged' | 'snoozed' | 'resolved';

export type TabletResolution = 'heartbeat-restored' | 'reassigned' | 'revoked' | 'inactive-kitchen' | 'disabled-rule';

export interface IncidentStep {
  deviceOfflineResolution?: TabletResolution;
  at: string;
  kind: 'opened' | 'screen' | 'sms' | 'call' | 'chat' | 'email' | 'owner' | 'ack' | 'snooze' | 'resolved' | 'reopened' | 'note' | 'customer_sms' | 'ai';
  to?: string;
  ok?: boolean;
  uncertain?: boolean;
  by?: string;
  message?: string;
}

export interface Incident {
  id: string;
  /** One incident per problem: e.g. "order_late:<orderId>", "device_offline:<deviceId>". */
  key: string;
  kind: IncidentKind;
  severity: Severity;
  status: IncidentStatus;
  /** French first (Québec team); English alongside. */
  title: string;
  titleEn: string;
  detail?: string;
  detailEn?: string;
  locationCode?: string | null;
  brandName?: string | null;
  channel?: string | null;
  orderId?: string | null;
  storeId?: string | null;
  deviceId?: string | null;
  /** Manager-verified restaurant assignment of this relay screen when the incident opened. */
  bindingRevision?: string | null;
  openedAt: string;
  updatedAt: string;
  /** Last time the rule saw the problem still there. */
  lastSeenAt: string;
  resolvedAt?: string | null;
  resolvedBy?: string | null;
  ackBy?: string | null;
  ackAt?: string | null;
  snoozedUntil?: string | null;
  /** Escalation level reached: 0 screen, 1 SMS, 2 call, 3 owner. */
  level: number;
  /** The first screen call is still due and has not been claimed for sending. */
  screenFirstCallPending?: true;
  /** A kitchen call is still due after a failed phone lookup or reservation. */
  kitchenFirstCallPending?: true;
  /** A receipt became critical while snoozed. Recheck on the next active detection. */
  posChatPending?: true;
  steps: IncidentStep[];
  /** Plain-language explanation and what to do (rule text, or Claude when ANTHROPIC_API_KEY is set). */
  explanation?: string | null;
  suggestions?: string[];
  /** Customer contact for late orders, when the platform shares a phone number. */
  customer?: { name?: string | null; phone?: string | null; draftFr?: string; draftEn?: string } | null;
  /** How many times the rule fired again while open. */
  count: number;
}

export interface RuleSetting {
  enabled: boolean;
  /** Escalate by SMS / call / owner (otherwise screen + chat only). */
  escalate: boolean;
}

export interface SharedScreenCallPreviewCheck {
  kind: 'screen_down' | 'screen_waiting';
  state: 'watch-off' | 'rule-off' | 'missing-number' | 'simulated';
  destination: string | null;
}

export type FirstCallRuleKind = 'device_offline' | SharedScreenCallPreviewCheck['kind'];

export interface FirstCallKitchen {
  code: string;
  name: string;
  route: 'shared' | 'kitchen' | 'missing' | 'invalid' | 'unknown';
}

/** Effective configuration for active kitchens. Null denotes an unavailable source. */
export interface FirstCallCoverage {
  watchEnabled: boolean | null;
  rules: Record<FirstCallRuleKind, boolean> | null;
  kitchens: FirstCallKitchen[] | null;
  distinctDestinations: number | null;
}

export interface SharedScreenCallPreview {
  callConfigured: boolean;
  checks: SharedScreenCallPreviewCheck[];
  coverage?: FirstCallCoverage;
}

export interface WatchSettings {
  enabled: boolean;
  /** Minutes after opening before each escalation step (an acknowledged incident stops escalating). */
  smsAfterMin: number;
  callAfterMin: number;
  ownerAfterMin: number;
  /** Order rules */
  unacceptedAfterSec: number;
  unseenAfterSec: number;
  lateAfterMin: number;
  courierWaitMin: number;
  /** Minutes of scheduled opening time since the latest local order activity. */
  silenceAfterMin: number;
  /** Quiet hours: only critical incidents escalate (screens still beep). */
  quietFrom: string;
  quietTo: string;
  /** Post warnings and critical incidents to team chat (ALERT_WEBHOOK_URL). */
  postToChat: boolean;
  /** Use Claude to explain incidents (needs ANTHROPIC_API_KEY). */
  aiExplain: boolean;
  /** Text late customers automatically with the delay message (only when the platform shares a phone). */
  autoTextLateCustomers: boolean;
  /** Extra numbers that get every critical alert (support line / live agent), E.164. */
  supportPhones: string[];
  /** Optional shared destination for tablet and platform screen incidents, E.164. */
  screenAlertPhone: string | null;
  rules: Record<IncidentKind, RuleSetting>;
  updatedAt?: string;
  updatedBy?: string;
}

export const INCIDENT_KINDS: IncidentKind[] = [
  'order_unaccepted', 'order_unseen', 'order_late', 'courier_waiting', 'pos_failed', 'store_unmapped', 'store_offline', 'store_deactivated',
  'device_offline', 'device_muted', 'screen_down', 'screen_waiting', 'cancel_spike', 'sync_stale', 'platform_auth_failed', 'webhook_unreadable', 'menu_failed', 'payout_gap', 'customer_issue', 'platform_silent', 'mev_pending',
];

export const KIND_LABEL: Record<IncidentKind, { fr: string; en: string }> = {
  order_unaccepted: { fr: 'Commande en attente', en: 'Order waiting' },
  order_unseen: { fr: 'Commande non vue en cuisine', en: 'Order not seen in the kitchen' },
  order_late: { fr: 'Commande en retard', en: 'Late order' },
  courier_waiting: { fr: 'Livreur qui attend', en: 'Courier waiting' },
  pos_failed: { fr: 'Reçu Clover à vérifier', en: 'Verify the Clover receipt' },
  store_unmapped: { fr: 'Commande d’un magasin non relié', en: 'Order from an unmapped store' },
  store_offline: { fr: 'Magasin hors ligne', en: 'Store offline' },
  store_deactivated: { fr: 'Magasin désactivé', en: 'Store deactivated' },
  device_offline: { fr: 'Tablette éteinte', en: 'Tablet off' },
  device_muted: { fr: 'Tablette sans son', en: 'Tablet muted' },
  screen_down: { fr: 'Écran de plateforme déconnecté', en: 'Platform screen down' },
  screen_waiting: { fr: 'Commande ou notification sur un écran de plateforme', en: 'Order or notification on a platform screen' },
  cancel_spike: { fr: 'Annulations en hausse', en: 'Cancellation spike' },
  sync_stale: { fr: 'Statuts pas à jour', en: 'Statuses not refreshed' },
  platform_auth_failed: { fr: 'Autorisation de plateforme refusée', en: 'Platform authorization refused' },
  webhook_unreadable: { fr: 'Message illisible d’une plateforme', en: 'Unreadable platform message' },
  menu_failed: { fr: 'Action non reçue par une plateforme', en: 'Action not received by a platform' },
  payout_gap: { fr: 'Argent à récupérer', en: 'Money to recover' },
  customer_issue: { fr: 'Problème client', en: 'Customer issue' },
  platform_silent: { fr: 'Réception des commandes à vérifier', en: 'Order intake needs a check' },
  mev_pending: { fr: 'Facture Revenu Québec en attente', en: 'Revenu Québec invoice waiting' },
};

const on = (escalate = true): RuleSetting => ({ enabled: true, escalate });

export const DEFAULT_RULES: Record<IncidentKind, RuleSetting> = {
  order_unaccepted: on(), order_unseen: on(), order_late: on(), courier_waiting: on(), pos_failed: on(), store_unmapped: on(),
  store_offline: on(), store_deactivated: on(), device_offline: on(), device_muted: on(), screen_down: on(), screen_waiting: on(),
  cancel_spike: on(false), sync_stale: on(), platform_auth_failed: on(false), webhook_unreadable: on(false), menu_failed: on(), payout_gap: on(false), customer_issue: on(false), platform_silent: on(), mev_pending: on(),
};

export const DEFAULT_WATCH: WatchSettings = {
  enabled: true,
  smsAfterMin: 2,
  callAfterMin: 5,
  ownerAfterMin: 10,
  unacceptedAfterSec: 60,
  unseenAfterSec: 120,
  lateAfterMin: 5,
  courierWaitMin: 3,
  silenceAfterMin: 180,
  quietFrom: '23:30',
  quietTo: '07:00',
  postToChat: true,
  aiExplain: true,
  autoTextLateCustomers: false,
  supportPhones: [],
  screenAlertPhone: null,
  rules: DEFAULT_RULES,
};
