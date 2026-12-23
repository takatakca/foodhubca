// The courier fleets behind "Call a courier": DoorDash Drive, Uber Direct, Skip Delivery, and our own couriers.
import type { CourierPosition, DeliveryProof, DeliveryQuote, DeliveryStatus, DropoffAddress, FleetKey, UberDirectOptions } from './types';

/** Address parts for fleets that want them structured (Uber Direct). */
export type AddressParts = Pick<DropoffAddress, 'street' | 'unit' | 'city' | 'province' | 'postalCode' | 'country'>;

/** Everything a fleet needs to price and send a courier. Money in dollars here; each fleet converts to cents. */
export interface DeliveryRequest {
  /** Our delivery id (external_delivery_id / external_id). */
  id: string;
  pickup: { businessName: string; address: string; parts?: AddressParts; phone: string; instructions?: string; locationCode: string };
  dropoff: { name: string; givenName?: string; familyName?: string; address: string; parts?: AddressParts; phone: string; email?: string; instructions?: string; lat?: number; lng?: number; businessName?: string };
  orderValue: number;
  tip: number;
  currency: string;
  items: Array<{ name: string; quantity: number; price?: number; externalId?: string; description?: string }>;
  /** Ready for pickup at (ISO). Absent = as soon as possible. */
  pickupAt?: string;
  containsAlcohol: boolean;
  /** Minimum age to check at the door (alcohol). */
  minAge?: number;
  /** Undeliverable: bring it back, or leave / dispose. */
  undeliverable: 'return_to_pickup' | 'dispose';
  /** Order number the kitchen and the courier both see. */
  reference: string;
  /** Let the fleet text the customer its own status messages too. */
  fleetSms: boolean;
  /** Uber Direct options (Settings → Delivery); absent = Uber's defaults. */
  uber?: UberDirectOptions;
}

export interface FleetResult {
  ok: boolean;
  /** 'blocked' = nothing was sent (missing credentials, live switch off in production, needs platform approval). */
  status: 'done' | 'blocked' | 'error';
  message: string;
  httpStatus?: number;
  fleetDeliveryId?: string;
  deliveryStatus?: DeliveryStatus;
  fee?: number;
  trackingUrl?: string;
  supportReference?: string;
  pickupEta?: string;
  dropoffEta?: string;
  courier?: CourierPosition;
  proof?: DeliveryProof;
  dropoffPin?: string;
  /** Our own fleet: the courier the delivery was assigned to. */
  assignedCourierId?: string;
  raw?: unknown;
}

export interface FleetReadiness {
  fleet: FleetKey;
  label: string;
  configured: boolean;
  canSend: boolean;
  environment: 'sandbox' | 'production';
  missing: string[];
  note: string;
  noteFr: string;
  webhookPath: string;
}

/** A status event pushed by a fleet webhook, normalised. */
export interface FleetEvent {
  fleet: FleetKey;
  /** Our delivery id when the fleet echoes it, else the fleet's id. */
  ref: string;
  fleetDeliveryId?: string;
  status: DeliveryStatus | null;
  event: string;
  at: string;
  fee?: number;
  trackingUrl?: string;
  supportReference?: string;
  pickupEta?: string;
  dropoffEta?: string;
  courier?: CourierPosition;
  cancelReason?: string;
  /** Proof of pickup / delivery photos and the customer's signature, when the fleet sends them. */
  proof?: DeliveryProof;
  /** An informational event (batched, shopping complete, parcel scan…) shown on the delivery timeline. */
  note?: string;
  dropoffPin?: string;
}

export interface CourierFleet {
  key: FleetKey;
  label: string;
  readiness(): FleetReadiness;
  quote(req: DeliveryRequest): Promise<DeliveryQuote>;
  /** Book the courier. With a fresh quote the fleet accepts it; otherwise it creates the delivery directly. */
  create(req: DeliveryRequest, quote?: DeliveryQuote): Promise<FleetResult>;
  get(id: string, fleetDeliveryId?: string): Promise<FleetResult>;
  cancel(id: string, fleetDeliveryId?: string): Promise<FleetResult>;
  verifyWebhook(headers: Headers, rawBody: string): boolean;
  parseWebhook(body: unknown): FleetEvent | null;
}

export const FLEET_LABELS: Record<FleetKey, string> = { doordash_drive: 'DoorDash Drive', uber_direct: 'Uber Direct', skip_daas: 'Skip Delivery', own_fleet: 'Our couriers' };

export const blocked = (message: string): FleetResult => ({ ok: false, status: 'blocked', message });

/** No clear answer (timeout, dropped connection, server error): what was asked may have been done all the same. */
export const unanswered = (r: FleetResult): boolean => !r.ok && (r.httpStatus === 0 || (r.httpStatus ?? 0) >= 500);
