import { allowed, denied, isModeratorRole, type Permission, type Role } from './roles';

/** Group actions that depend only on the actor's role. */
export const GROUP_ACTIONS = [
  'rename',
  'changePhoto',
  'addMember',
  'manageInvites',
  'pin',
  'setHistoryVisibility',
  'setSlowMode',
] as const;
export type GroupAction = (typeof GROUP_ACTIONS)[number];

export const canManageGroup = (role: Role): Permission =>
  isModeratorRole(role) ? allowed : denied();

export interface Target {
  readonly role: Role;
  readonly isSelf: boolean;
}

/** Admins can do nothing to the owner; only the owner removes admins. */
export const canRemoveMember = (actor: Role, target: Target): Permission => {
  if (target.isSelf || target.role === 'owner' || !isModeratorRole(actor)) return denied();
  if (target.role === 'admin' && actor !== 'owner') return denied();
  return allowed;
};

/** Ownership moves only through `canTransferOwnership`. */
export const canChangeRole = (
  actor: Role,
  target: Target,
  next: Exclude<Role, 'owner'>,
): Permission => {
  if (target.role === 'owner' || !isModeratorRole(actor)) return denied();
  const demotion = target.role === 'admin' && next === 'member';
  return demotion && actor !== 'owner' && !target.isSelf ? denied() : allowed;
};

export const canTransferOwnership = (actor: Role, target: Target): Permission =>
  actor === 'owner' && !target.isSelf ? allowed : denied();

export const canLeave = (role: Role, otherMembers: number): Permission =>
  role === 'owner' && otherMembers > 0 ? denied('OWNER_MUST_TRANSFER') : allowed;
