import { receiveRestaurantLead } from '../restaurant-leads/receive';

export const dynamic = 'force-dynamic';

// A cached form must fail visibly on older releases whose directory intake cannot deduplicate retries.
export function POST(req: Request) {
  return receiveRestaurantLead(req, 'foodhub');
}
