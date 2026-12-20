export type OptionALocation = "NDG_6284";
export interface OptionAMapping {
  channel: "uber_eats";
  channelStoreId: string;
  platformStoreName: string;
  brandName: string;
  locationCode: OptionALocation;
  cloverMerchantId: "YJ4W50YPJQSQ1";
  autoAccept: false;
}
export interface OptionAPayload {
  schemaVersion: 1;
  status: "READY_FOR_OWNER_REVIEW_NOT_APPLIED";
  channel: "uber_eats";
  mappings: OptionAMapping[];
}
export function buildOptionAPayload(input?: {
  ndg6284MerchantId?: string;
}): OptionAPayload;
