import { allowed, denied, isModeratorRole, type Permission, type Role } from './roles';

export type ChatType = 'direct' | 'group';

export interface WriteContext {
  readonly banned: boolean;
  readonly isMember: boolean;
  readonly chatType: ChatType;
  /** The other person in a direct chat has blocked the actor. */
  readonly blockedByPeer: boolean;
  /** The actor has blocked the other person in a direct chat. */
  readonly blockingPeer: boolean;
}

/** Applies to every write into a chat: send, edit, react, pin, forward into it. */
export const canWrite = (context: WriteContext): Permission => {
  if (context.banned) return denied('ACCOUNT_BANNED');
  if (!context.isMember) return denied('CHAT_NOT_FOUND');
  if (context.chatType === 'group') return allowed;
  if (context.blockedByPeer) return denied('CHAT_BLOCKED');
  return context.blockingPeer ? denied('BLOCKED_BY_YOU') : allowed;
};

/** Milliseconds the member still has to wait in slow mode; 0 when free to send. */
export const slowModeWaitMs = (input: {
  readonly role: Role;
  readonly slowModeSeconds: number;
  readonly lastSentAt: Date | null;
  readonly now: Date;
}): number => {
  if (input.slowModeSeconds === 0 || isModeratorRole(input.role)) return 0;
  if (input.lastSentAt === null) return 0;
  const free = input.lastSentAt.getTime() + input.slowModeSeconds * 1000;
  return Math.max(0, free - input.now.getTime());
};

export const showsReaders = (memberCount: number, maxMembers: number): boolean =>
  memberCount <= maxMembers;

/** History visibility: a member sees only messages after their `historyFromSeq`. */
export const isInHistory = (seq: number, historyFromSeq: number): boolean => seq > historyFromSeq;

export const historyFromOnJoin = (historyVisible: boolean, lastSeq: number): number =>
  historyVisible ? 0 : lastSeq;

export const isMuted = (
  mute: { readonly mutedForever: boolean; readonly mutedUntil: Date | null },
  at: Date,
): boolean =>
  mute.mutedForever || (mute.mutedUntil !== null && at.getTime() < mute.mutedUntil.getTime());
