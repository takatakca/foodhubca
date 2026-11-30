import type { FoodHubUser } from './types';

type TeamScope = Pick<FoodHubUser, 'role' | 'locations'>;

/** Managing a person changes the entire account, including every kitchen assigned to it. */
export function canManageTeamMember(actor: TeamScope, member: TeamScope): boolean {
  if (actor.role === 'owner') return true;
  return actor.role === 'manager' && member.role !== 'owner' && member.role !== 'manager' &&
    (!actor.locations.length || (member.locations.length > 0 && member.locations.every(code => actor.locations.includes(code))));
}
