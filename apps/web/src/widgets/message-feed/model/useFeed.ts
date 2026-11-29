import { historySchema, type History } from '@messenger/shared/schemas/api/messages';
import type { Message } from '@messenger/shared/schemas/entities';
import { useInfiniteQuery, type InfiniteData } from '@tanstack/react-query';
import { useEffect, useMemo } from 'react';
import { mergeFeed } from '../../../entities/message';
import { useReplica, useSnapshot } from '../../../entities/replica';
import { messagesHistory } from '../../../shared/api/generated/messages/messages';
import { firstParam, MAX_PAGES, newerParam, olderParam, PAGE_SIZE, type PageParam } from './pages';

/** History pages from the server, kept live by the replica. */
export const useFeed = (chatId: number, jumpTo: number | undefined, visit: number) => {
  const replica = useReplica();
  const { state, outside, generation } = useSnapshot();
  const slot = state.chats[chatId];
  const period = slot?.self?.joinedSeq;
  const query = useInfiniteQuery<
    History,
    unknown,
    InfiniteData<History, PageParam>,
    unknown[],
    PageParam
  >({
    // Asking for the same place again starts from its page: it may have been let go.
    queryKey: ['history', chatId, jumpTo ?? 'end', visit, period, generation],
    queryFn: async ({ pageParam }) =>
      historySchema.parse(await messagesHistory(chatId, { ...pageParam, limit: PAGE_SIZE })),
    initialPageParam: firstParam(jumpTo),
    getPreviousPageParam: olderParam,
    getNextPageParam: newerParam,
    maxPages: MAX_PAGES,
    staleTime: 0,
    gcTime: 0,
    // Opened offline, the older history becomes available with the connection.
    refetchOnReconnect: true,
  });
  const pages = query.data?.pages;
  const atEnd = pages !== undefined && !pages.at(-1)?.hasMoreAfter;

  // The newest page is kept on the device, for reading offline.
  const newest = atEnd ? pages.at(-1) : undefined;
  useEffect(() => {
    if (newest) void replica.remember(chatId, newest.messages, !newest.hasMoreBefore);
  }, [newest, chatId, replica]);

  const messages = useMemo(() => {
    const loaded: Message[] = pages?.flatMap((page) => page.messages) ?? [];
    return mergeFeed({ pages: loaded, slot, atEnd, outside });
  }, [pages, slot, atEnd, outside]);
  const myReactions = useMemo(() => {
    const mine = new Map<number, string | null>();
    for (const page of pages ?? []) {
      for (const reaction of page.myReactions) mine.set(reaction.seq, reaction.emoji);
    }
    for (const [seq, reaction] of Object.entries(slot?.myReactions ?? {})) {
      mine.set(Number(seq), reaction.emoji);
    }
    return mine;
  }, [pages, slot]);
  return { query, messages, myReactions, atEnd: atEnd || pages === undefined };
};
