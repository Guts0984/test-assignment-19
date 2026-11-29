import { storedSenderState, type SenderState } from '@messenger/shared/message-state/sender';
import type { ChatSlot } from '@messenger/shared/sync/state';

/** How far another member's device has received, and how far anyone else has read. */
export const watermarks = (slot: ChatSlot, me: number) => {
  const { delivery, readers } = slot;
  const delivered = !delivery
    ? 0
    : delivery.topUserId === me
      ? delivery.secondSeq
      : delivery.topSeq;
  const read = Object.entries(readers)
    .filter(([userId]) => Number(userId) !== me)
    .reduce((most, [, seq]) => Math.max(most, seq), 0);
  return { delivered: Math.max(delivered, read), read };
};

/** The sender's status of a stored message of their own. */
export const sentStatus = (slot: ChatSlot, me: number, seq: number): SenderState => {
  const { delivered, read } = watermarks(slot, me);
  return storedSenderState(seq, delivered, read);
};
