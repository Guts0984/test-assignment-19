import type { SeedChat } from './chats';
import { usernameOf } from './profile';
import { createRng, mixSeed } from './rng';
import { sentence } from './vocabulary';

export const PLACEHOLDERS = [
  {
    key: 'seed/placeholder.txt',
    name: 'notes.txt',
    mime: 'application/octet-stream',
    kind: 'file',
    body: 'Seed placeholder file.\n',
  },
  {
    key: 'seed/placeholder.png',
    name: 'photo.png',
    mime: 'image/png',
    kind: 'image',
    body: Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
      'base64',
    ),
  },
] as const;

export const REACTIONS = ['👍', '❤️', '😂'] as const;

export interface SeedMessage {
  readonly id: number;
  readonly chatId: number;
  readonly seq: number;
  readonly senderId: number;
  readonly clientMsgId: string;
  readonly text: string | null;
  readonly state: 'active' | 'edited' | 'deleted';
  readonly version: number;
  readonly replyToSeq: number | null;
  readonly reactions: readonly { readonly userId: number; readonly emoji: string }[];
  readonly mentions: readonly number[];
  readonly attachment: (typeof PLACEHOLDERS)[number] | null;
  readonly createdAt: Date;
  readonly changedAt: Date | null;
}

const TWO_YEARS_MS = 730 * 24 * 3600 * 1000;

/** Messages of a chat are spread evenly over two years and end shortly before the anchor. */
export const createdAt = (chat: SeedChat, seq: number, anchor: Date): Date => {
  const span = TWO_YEARS_MS / chat.messageCount;
  const lag = (chat.id % 10_000) * 137;
  return new Date(anchor.getTime() - lag - Math.floor((chat.messageCount - seq) * span) - 1000);
};

/** Unique by construction: random ids from 32-bit streams would collide at this volume. */
export const seededClientId = (messageId: number): string =>
  `5eed0000-0000-4000-8000-${messageId.toString(16).padStart(12, '0')}`;

export function* chatMessages(chat: SeedChat, seed: number, anchor: Date): Generator<SeedMessage> {
  const rng = createRng(mixSeed(seed, 2, chat.id));
  for (let seq = 1; seq <= chat.messageCount; seq += 1) {
    const senderId = rng.pick(chat.members);
    const roll = rng.next();
    const state = roll < 0.012 ? 'deleted' : roll < 0.045 ? 'edited' : 'active';
    const mentioned = chat.type === 'group' && rng.chance(0.01) ? rng.pick(chat.members) : null;
    const body = sentence(rng);
    const text = mentioned === null ? body : `@${usernameOf(mentioned)} ${body}`;
    const reacting = state !== 'deleted' && rng.chance(0.04) ? 1 + rng.below(3) : 0;
    const reactors = new Set(Array.from({ length: reacting }, () => rng.pick(chat.members)));
    const at = createdAt(chat, seq, anchor);
    yield {
      id: chat.idOffset + seq,
      chatId: chat.id,
      seq,
      senderId,
      clientMsgId: seededClientId(chat.idOffset + seq),
      text: state === 'deleted' ? null : text,
      state,
      version: state === 'active' ? 1 : 2,
      replyToSeq:
        state !== 'deleted' && seq > 1 && rng.chance(0.05)
          ? seq - 1 - rng.below(Math.min(seq - 1, 20))
          : null,
      reactions: [...reactors].map((userId) => ({ userId, emoji: rng.pick(REACTIONS) })),
      mentions: state !== 'deleted' && mentioned !== null ? [mentioned] : [],
      attachment: state !== 'deleted' && rng.chance(0.004) ? rng.pick(PLACEHOLDERS) : null,
      createdAt: at,
      changedAt:
        state === 'active' ? null : new Date(Math.min(at.getTime() + 60_000, anchor.getTime())),
    };
  }
}
