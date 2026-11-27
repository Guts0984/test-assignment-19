import type { Prisma } from '@messenger/db/client';

export type ChangeEventInput =
  /** Visible to the members of a chat. */
  | { readonly kind: 'message' | 'read'; readonly chatId: bigint; readonly ref: bigint }
  | { readonly kind: 'chat' | 'delivery'; readonly chatId: bigint }
  /** Visible to one user only. */
  | {
      readonly kind: 'joined' | 'removed' | 'self' | 'unread';
      readonly userId: bigint;
      readonly chatId: bigint;
    }
  | {
      readonly kind: 'hidden' | 'myReaction';
      readonly userId: bigint;
      readonly chatId: bigint;
      readonly ref: bigint;
    }
  | { readonly kind: 'block'; readonly userId: bigint; readonly ref: bigint }
  | { readonly kind: 'settings'; readonly userId: bigint };

/** Appends to the change feed in the caller's transaction. Rows hold references only. */
export const recordChanges = async (
  tx: Prisma.TransactionClient,
  now: Date,
  ...changes: readonly ChangeEventInput[]
): Promise<void> => {
  await tx.changeEvent.createMany({
    data: changes.map((change) => ({ ...change, createdAt: now })),
  });
};
