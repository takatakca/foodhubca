export type OptionALocation = "SAINT_LEONARD" | "NDG_MAIN";
export interface OptionAMapping {
  channel: "uber_eats";
  channelStoreId: string;
  platformStoreName: string;
  brandName: string;
  locationCode: OptionALocation;
  cloverMerchantId: string;
  autoAccept: false;
}
export interface OptionAPayload {
  schemaVersion: 1;
  status: "REFERENCE_ONLY_BLOCKED_PENDING_CLOVER_IDS_AND_OWNER_GET" | "READY_FOR_OWNER_REVIEW_NOT_APPLIED";
  channel: "uber_eats";
  mappings: OptionAMapping[];
}
export function buildOptionAPayload(input?: {
  saintLeonardMerchantId?: string;
  ndgMainMerchantId?: string;
}): OptionAPayload;
