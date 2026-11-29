import type { Change } from '@messenger/shared/schemas/changes';

/**
 * Tells connected devices what changed, after the transaction committed. Delivery is
 * best effort: the change feed is what guarantees a device learns of everything.
 */
export interface Publisher {
  /** Changes that look the same to every member of the chat. */
  readonly toChat: (chatId: number, epoch: number, changes: readonly Change[]) => void;
  /** Something about the chat changed that each member must fetch for themselves. */
  readonly hintChat: (chatId: number, epoch: number) => void;
  readonly hintUser: (userId: number) => void;
  readonly joined: (chatId: number, userIds: readonly number[]) => Promise<void>;
  /** Resolves once connected devices of the member no longer receive the chat. */
  readonly removed: (chatId: number, userId: number, epoch: number) => Promise<void>;
}
