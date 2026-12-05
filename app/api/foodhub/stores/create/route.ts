import { withPerm } from '@/lib/foodhub/auth';
import { saveMapping } from '../save-mapping';

// A cached new-store form receives 404 after rollback instead of invoking the old upsert.
export const POST = withPerm('stores:map', (req, _ctx, actor) => saveMapping(req, actor, 'create'));
