import { allowed, denied, type Permission, type Role } from './roles';

export type ServerMessageState = 'active' | 'edited' | 'deleted';

export interface DeleteForEveryone {
  readonly isAuthor: boolean;
  /** Actor's role in a group; null in a direct chat. */
  readonly actorRole: Role | null;
  /** Author's current role; null in a direct chat or when the author has left. */
  readonly authorRole: Role | null;
  readonly createdAt: Date;
  readonly now: Date;
  readonly windowMs: number;
}

const moderates = (actor: Role | null, author: Role | null): boolean =>
  actor === 'owner' || (actor === 'admin' && author !== 'owner');

/** Authors have a time window (exclusive); group moderators do not. */
export const canDeleteForEveryone = (input: DeleteForEveryone): Permission => {
  if (moderates(input.actorRole, input.authorRole)) return allowed;
  if (!input.isAuthor) return denied();
  const age = input.now.getTime() - input.createdAt.getTime();
  return age < input.windowMs ? allowed : denied('DELETE_WINDOW_EXPIRED');
};

export const canEdit = (message: {
  readonly isAuthor: boolean;
  readonly state: ServerMessageState;
  readonly isForwarded: boolean;
}): Permission => {
  if (!message.isAuthor) return denied();
  if (message.state === 'deleted') return denied('MESSAGE_DELETED');
  return message.isForwarded ? denied('FORWARD_NOT_EDITABLE') : allowed;
};
