import type { FoodHubJob } from './types';

export const UBER_POLL_MISMATCH_REASON = 'Uber polled order details do not match the listed order and store';
export const UBER_SIGNED_IDENTITY_MISMATCH = 'Uber Eats order details do not match the signed order or store. Check the original notification and the order in Uber Eats before replaying.';
export const UBER_CUSTOMER_ORDER_EDIT = 'orders.customer_order_edit';
/** Uber uses both forms for the customer’s response to an out-of-stock question. */
export const UBER_FULFILLMENT_ISSUE_RESOLVED = /^orders?\.fulfillment_issues\.resolved$/;

export class UberSignedOrderIdentityMismatch extends Error {
  constructor() {
    super(UBER_SIGNED_IDENTITY_MISMATCH);
  }
}

export const UBER_REVIEW_PAGE_SIZE = 5;

export type UberReviewNotice = {
  id: string;
  createdAt: string;
  reason: 'order_store_mismatch';
  orderRef: string | null;
  storeRef: string | null;
};

export type UberReviewPage = { offset: number; hasMore: boolean; notices: UberReviewNotice[] };

export function isUberPollReviewNotice(job: FoodHubJob): boolean {
  return job.channel === 'uber_eats' && job.kind === 'webhook_unparsed'
    && job.request?.replayable === false && job.result?.reason === UBER_POLL_MISMATCH_REASON;
}
