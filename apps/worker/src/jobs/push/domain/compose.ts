import { snippetOf } from '@messenger/shared/messages/text';

export interface PushItem {
  readonly sender: string;
  readonly text: string | null;
  readonly mention: boolean;
}

/** What one push says about the messages grouped into it. */
export const composePush = (items: readonly PushItem[], chatTitle: string | null): string => {
  const [only] = items;
  if (!only) throw new Error('a push needs at least one message');
  const prefix = chatTitle === null ? '' : `${snippetOf(chatTitle)}: `;
  const mentioned = items.find((item) => item.mention);
  if (items.length > 1) {
    const note = mentioned ? ` (${mentioned.sender} mentioned you)` : '';
    return `${prefix}${items.length} new messages${note}`;
  }
  const body = only.text === null ? 'sent a file' : snippetOf(only.text);
  return only.mention
    ? `${prefix}${only.sender} mentioned you: ${body}`
    : `${prefix}${only.sender}: ${body}`;
};

export const dedupKey = (sessionId: bigint, chatId: bigint, windowStart: Date): string =>
  `${sessionId}:${chatId}:${windowStart.getTime()}`;
