import { withPerm } from '@/lib/foodhub/auth';
import { removeMapping } from '../remove-mapping';

// The old server has no version-checked route. A cached confirmation cannot remove a mapping on rollback.
export const DELETE = withPerm('stores:map', (req, _ctx, actor) => removeMapping(req, actor, true));
