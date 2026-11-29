import { RULES } from '@messenger/shared/rules/constants';
import { canDeleteForEveryone, canEdit } from '@messenger/shared/permissions/message';
import { canManageGroup } from '@messenger/shared/permissions/group';
import type { Role } from '@messenger/shared/permissions/roles';
import type { Message } from '@messenger/shared/schemas/entities';

export interface Viewer {
  readonly userId: number;
  readonly role: Role;
  readonly chatType: 'direct' | 'group';
  /** Role of the message's author, when known. */
  readonly authorRole: Role | null;
  readonly pinned: boolean;
  readonly showsReaders: boolean;
}

export type Action =
  | 'reply'
  | 'react'
  | 'forward'
  | 'edit'
  | 'pin'
  | 'unpin'
  | 'readers'
  | 'report'
  | 'deleteForMe'
  | 'deleteForEveryone';

/** The actions to offer; the server enforces the same shared rules again. */
export const messageActions = (
  message: Message,
  viewer: Viewer,
  now: number,
): readonly Action[] => {
  const own = message.senderId === viewer.userId;
  if (message.state === 'deleted') return ['deleteForMe'];
  const group = viewer.chatType === 'group';
  const moderates = !group || canManageGroup(viewer.role).ok;
  const edit = canEdit({
    isAuthor: own,
    state: message.state,
    isForwarded: message.forwardedFrom !== null,
  });
  const erase = canDeleteForEveryone({
    isAuthor: own,
    actorRole: group ? viewer.role : null,
    authorRole: group ? viewer.authorRole : null,
    createdAt: new Date(message.createdAt),
    now: new Date(now),
    windowMs: RULES.deleteWindowHours * 3_600_000,
  });
  const offered: (Action | false)[] = [
    'reply',
    'react',
    'forward',
    edit.ok && 'edit',
    moderates && (viewer.pinned ? 'unpin' : 'pin'),
    own && viewer.showsReaders && 'readers',
    !own && 'report',
    'deleteForMe',
    erase.ok && 'deleteForEveryone',
  ];
  return offered.filter((action): action is Action => action !== false);
};
