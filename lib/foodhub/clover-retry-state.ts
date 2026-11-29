import type { OrderTimeline, StoredOrder } from './types';

type WithTimeline = Pick<StoredOrder, 'timeline'>;
type Retry = NonNullable<OrderTimeline['posRetry']>;

export function cloverRetryDueAt(order: WithTimeline): string | null {
  const timeline = order.timeline;
  const retry = timeline?.posRetry;
  if (!retry) return null;
  return timeline?.doorDashIntakeRoute && retry.doorDashNextAt !== undefined
    ? retry.doorDashNextAt : retry.nextAt;
}

/** Leave the deadline the rollback build reads empty for a retry that requires route verification. */
export function withCloverRetryDueAt(order: WithTimeline, retry: Retry, dueAt: string | null): Retry {
  return order.timeline?.doorDashIntakeRoute
    ? { ...retry, nextAt: null, doorDashNextAt: dueAt }
    : { ...retry, nextAt: dueAt };
}
