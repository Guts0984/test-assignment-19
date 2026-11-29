import { searchQuery } from '@messenger/shared/messages/text';
import type { SearchResult } from '@messenger/shared/schemas/api/messages';
import { apiError } from '../../common/api-error';
import { peerOf, requireMember } from '../core/access';
import type { Deps } from '../core/deps';
import { hydrateMessages } from '../entities/messages';
import { searchHits } from './search.repo';

const PAGE = 20;

/** Searches only what the user can read now: membership and history are in the query. */
export const search = async (
  { db }: Deps,
  userId: bigint,
  input: { q: string; chatId?: number | undefined; cursor?: string | undefined },
): Promise<SearchResult> => {
  const query = searchQuery(input.q);
  if (!query) throw apiError('VALIDATION_FAILED', { fields: { q: 'enter a word' } });
  if (input.chatId !== undefined) await requireMember(db, input.chatId, userId);
  const [at, id] = input.cursor?.split('_').map(Number) ?? [];
  const after =
    at === undefined || id === undefined ? undefined : { at: new Date(at), id: BigInt(id) };
  const request = { userId, query, chatId: input.chatId, after, limit: PAGE + 1 };
  const hits = await searchHits(db, request);
  const shown = hits.slice(0, PAGE);
  const rows = await db.message.findMany({ where: { id: { in: shown.map((hit) => hit.id) } } });
  const members = await db.membership.findMany({
    where: { userId, chatId: { in: rows.map((row) => row.chatId) } },
  });
  const historyFrom = new Map(members.map((m) => [m.chatId, m.historyFromSeq]));
  const messages = await hydrateMessages(db, rows, { userId, historyFrom });
  const chats = await db.chat.findMany({ where: { id: { in: rows.map((row) => row.chatId) } } });
  const peers = await db.user.findMany({
    where: { id: { in: chats.flatMap((chat) => peerOf(chat, userId) ?? []) } },
  });
  const titles = new Map(
    chats.map((chat) => {
      const peer = peers.find((user) => user.id === peerOf(chat, userId));
      return [Number(chat.id), chat.title ?? peer?.username ?? ''];
    }),
  );
  const last = shown.at(-1);
  return {
    hits: shown.flatMap((hit) => {
      const message = messages.find((m) => m.id === Number(hit.id));
      return message ? [{ message, chatTitle: titles.get(message.chatId) ?? '' }] : [];
    }),
    nextCursor: hits.length > PAGE && last ? `${last.created_at.getTime()}_${last.id}` : null,
  };
};
