export interface UnreadMessage {
  readonly seq: number;
  readonly senderId: number;
  readonly deleted: boolean;
}

export interface UnreadViewer {
  readonly userId: number;
  readonly readUpTo: number;
  readonly historyFromSeq: number;
  readonly blockedSenders: ReadonlySet<number>;
  readonly hiddenSeqs: ReadonlySet<number>;
}

/** The definition of "unread". The database function `unread_count` must agree with it. */
export const isUnread = (message: UnreadMessage, viewer: UnreadViewer): boolean =>
  message.seq > Math.max(viewer.readUpTo, viewer.historyFromSeq) &&
  !message.deleted &&
  message.senderId !== viewer.userId &&
  !viewer.blockedSenders.has(message.senderId) &&
  !viewer.hiddenSeqs.has(message.seq);

export const countUnread = (messages: Iterable<UnreadMessage>, viewer: UnreadViewer): number => {
  let count = 0;
  for (const message of messages) if (isUnread(message, viewer)) count += 1;
  return count;
};

/** The read marker only moves forward and never passes the last message. */
export const advanceReadMarker = (current: number, requested: number, lastSeq: number): number =>
  Math.max(current, Math.min(requested, lastSeq));
