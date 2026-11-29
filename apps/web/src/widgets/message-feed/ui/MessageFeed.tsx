import { useVirtualizer } from '@tanstack/react-virtual';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { quoteText, sentStatus } from '../../../entities/message';
import { useOutboxEntries } from '../../../entities/outbox';
import { useSnapshot } from '../../../entities/replica';
import { errorText } from '../../../shared/lib/form-errors';
import { navigate, useVisit } from '../../../shared/lib/location';
import { chatPath } from '../../../shared/lib/routes';
import { Button, FormError } from '../../../shared/ui/controls';
import { Spinner } from '../../../shared/ui/surfaces';
import { anchoredScroll, nearEnd, type Anchor } from '../model/pages';
import { useFeed } from '../model/useFeed';
import type { Message } from '@messenger/shared/schemas/entities';
import type { ReactNode } from 'react';
import { Bubble } from './Bubble';
import { Pending } from './Pending';

export interface MessageFeedProps {
  readonly chatId: number;
  readonly jumpTo: number | undefined;
  /** The actions of one message. */
  readonly menu: (message: Message, myReaction: string | null) => ReactNode;
  readonly onReact: (message: Message, emoji: string | null) => void;
  /** Called while the newest message is on screen. */
  readonly onSeen: (seq: number) => void;
}

/**
 * A virtualised feed: only the rows on screen exist in the DOM, pages load at both
 * edges, and the row being read stays put when older ones arrive above it.
 */
export const MessageFeed = ({ chatId, jumpTo, menu, onReact, onSeen }: MessageFeedProps) => {
  const { state, outside } = useSnapshot();
  const slot = state.chats[chatId];
  const visit = useVisit();
  const { query, messages, myReactions, atEnd } = useFeed(chatId, jumpTo, visit);
  const pending = useOutboxEntries().filter((e) => e.chatId === chatId).length;
  const scroller = useRef<HTMLDivElement>(null);
  const anchor = useRef<Anchor | null>(null);
  const stick = useRef(jumpTo === undefined);
  /** The navigation already acted on. */
  const arrived = useRef<string | null>(null);
  const [away, setAway] = useState(false);

  const virtualizer = useVirtualizer({
    count: messages.length,
    getScrollElement: () => scroller.current,
    estimateSize: () => 64,
    getItemKey: (index) => messages[index]?.seq ?? index,
    overscan: 8,
  });

  const lastSeq = messages.at(-1)?.seq ?? 0;
  const firstSeq = messages[0]?.seq ?? 0;

  const seen = useCallback(() => {
    if (atEnd && stick.current && document.visibilityState === 'visible' && lastSeq > 0) {
      onSeen(lastSeq);
    }
  }, [atEnd, lastSeq, onSeen]);

  // Rows arrived above or below: keep the anchored row, or follow the end.
  useLayoutEffect(() => {
    const element = scroller.current;
    if (!element || messages.length === 0) return;
    // Offline a jump goes to the nearest message held, and on once its page arrives.
    const source = query.data ? 'page' : 'held';
    const target = jumpTo === undefined ? `end:${visit}` : `${jumpTo}:${visit}:${source}`;
    if (arrived.current !== target) {
      // What the device holds shows first: the target's page has to be there.
      if (jumpTo !== undefined && query.isPending) return;
      arrived.current = target;
      anchor.current = null;
      stick.current = jumpTo === undefined;
      if (jumpTo !== undefined) {
        const index = messages.findIndex((m) => m.seq >= jumpTo);
        virtualizer.scrollToIndex(index >= 0 ? index : messages.length - 1, { align: 'center' });
        // Seen from here the end may be out of sight, with no scrolling to say so.
        setAway(element.scrollHeight > element.clientHeight && index < messages.length - 1);
        // Everything fits on the screen: there will be no scrolling to notice the end by.
        if (atEnd && element.scrollHeight <= element.clientHeight) {
          stick.current = true;
          seen();
        }
        return;
      }
    }
    if (stick.current && atEnd) {
      virtualizer.scrollToIndex(messages.length - 1, { align: 'end' });
      element.scrollTop = element.scrollHeight;
      return;
    }
    const kept = anchor.current;
    if (!kept) return;
    const index = messages.findIndex((m) => m.seq === kept.seq);
    const start = index >= 0 ? virtualizer.getOffsetForIndex(index, 'start')?.[0] : undefined;
    if (start !== undefined) element.scrollTop = anchoredScroll(kept, start);
  }, [firstSeq, lastSeq, pending, atEnd, jumpTo, visit, query.isPending, messages.length === 0]);

  useEffect(() => {
    seen();
    document.addEventListener('visibilitychange', seen);
    return () => document.removeEventListener('visibilitychange', seen);
  }, [seen]);

  const { fetchPreviousPage, fetchNextPage, hasPreviousPage, hasNextPage, isFetching } = query;
  const scrolled = () => {
    const element = scroller.current;
    if (!element) return;
    const { scrollTop, clientHeight, scrollHeight } = element;
    stick.current = atEnd && nearEnd(scrollTop, clientHeight, scrollHeight);
    setAway(!stick.current);
    const top = virtualizer.getVirtualItems().find((item) => item.end > scrollTop);
    const row = top ? messages[top.index] : undefined;
    anchor.current = top && row ? { seq: row.seq, offset: top.start - scrollTop } : null;
    if (!isFetching && hasPreviousPage && scrollTop < 400) void fetchPreviousPage();
    if (!isFetching && hasNextPage && scrollHeight - scrollTop - clientHeight < 400) {
      void fetchNextPage();
    }
    seen();
  };
  const toEnd = () => {
    stick.current = true;
    anchor.current = null;
    setAway(false);
    // After long reading the newest page is no longer loaded: it is asked for again.
    if (jumpTo !== undefined || !atEnd) navigate(chatPath(chatId), { replace: true });
    else virtualizer.scrollToIndex(messages.length - 1, { align: 'end' });
  };

  // For quotes: the newest version known of each message, on screen or not.
  const held = new Map(Object.values(slot?.messages ?? {}).map((m) => [m.seq, m]));
  for (const m of Object.values(outside)) {
    if (m.chatId === chatId && m.rev > (held.get(m.seq)?.rev ?? 0)) held.set(m.seq, m);
  }
  for (const m of messages) held.set(m.seq, m);
  const group = slot?.chat?.type === 'group';

  return (
    <div className="relative min-h-0 flex-1">
      <div
        ref={scroller}
        onScroll={scrolled}
        data-testid="feed"
        className="h-full overflow-y-auto overscroll-contain"
      >
        {query.isFetchingPreviousPage && <Spinner label="Loading earlier messages" />}
        {query.isPending && messages.length === 0 && <Spinner label="Loading messages" />}
        {query.isError && (
          <div className="p-2">
            <FormError message={`${errorText(query.error)} Showing what this device has.`} />
          </div>
        )}
        <div style={{ height: virtualizer.getTotalSize(), position: 'relative' }}>
          {virtualizer.getVirtualItems().map((item) => {
            const message = messages[item.index];
            if (!message) return null;
            const own = message.senderId === state.userId;
            const mine = myReactions.get(message.seq) ?? null;
            return (
              <div
                key={item.key}
                data-index={item.index}
                ref={virtualizer.measureElement}
                style={{
                  position: 'absolute',
                  top: 0,
                  left: 0,
                  width: '100%',
                  transform: `translateY(${item.start}px)`,
                }}
              >
                <Bubble
                  message={message}
                  own={own}
                  showSender={group && !own}
                  status={slot && own ? sentStatus(slot, state.userId, message.seq) : null}
                  quote={quoteText(message, held)}
                  myReaction={mine}
                  highlighted={message.seq === jumpTo}
                  menu={menu(message, mine)}
                  onQuote={(seq) => navigate(chatPath(chatId, seq))}
                  onReact={(emoji) => onReact(message, emoji)}
                />
              </div>
            );
          })}
        </div>
        {atEnd && <Pending chatId={chatId} />}
      </div>
      {(away || !atEnd) && (
        <Button className="absolute right-3 bottom-3 shadow" onClick={toEnd}>
          ↓ Latest
        </Button>
      )}
    </div>
  );
};
