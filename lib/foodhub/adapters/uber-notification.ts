export const UBER_ORDER_NOTIFICATION = /^orders(?:\.scheduled)?\.notification$/;

/** Uber's notification identifies the order by meta.resource_id or its order resource URL.
 * meta.user_id is the Uber store. Notification types unrelated to order intake have different semantics. */
export function uberNotificationIds(body: any) {
  if (!UBER_ORDER_NOTIFICATION.test(String(body?.event_type ?? ''))) return null;
  let orderId = String(body?.meta?.resource_id || body?.meta?.order_id || '');
  if (!orderId && typeof body.resource_href === 'string') {
    try {
      const match = /^\/v2\/eats\/order\/([^/]+)\/?$/.exec(new URL(body.resource_href).pathname);
      if (match) orderId = decodeURIComponent(match[1]);
    } catch { /* The handler retains unparseable order notices. */ }
  }
  return { orderId, channelStoreId: String(body?.meta?.user_id || '') };
}
