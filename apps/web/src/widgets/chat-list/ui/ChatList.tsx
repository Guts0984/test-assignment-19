import { totalUnread } from '@messenger/shared/sync/view';
import { chatSummaries, previewText } from '../../../entities/chat';
import { useOutboxEntries } from '../../../entities/outbox';
import { useWatchedPresence } from '../../../entities/presence';
import { useSnapshot } from '../../../entities/replica';
import { cx } from '../../../shared/lib/classes';
import { shortTime } from '../../../shared/lib/format';
import { chatPath } from '../../../shared/lib/routes';
import { Link } from '../../../shared/ui/Link';
import { Badge, Spinner } from '../../../shared/ui/surfaces';
import { ChatAvatar } from './ChatAvatar';

export interface ChatListProps {
  readonly activeChatId: number | null;
  readonly moderator: boolean;
}

export const ChatList = ({ activeChatId, moderator }: ChatListProps) => {
  const { state, ready } = useSnapshot();
  const waiting = useOutboxEntries();
  const now = Date.now();
  const chats = chatSummaries(state, now);
  const peers = chats.flatMap((chat) => chat.peerId ?? []).slice(0, 200);
  const presence = useWatchedPresence(peers);
  const total = totalUnread(state);
  return (
    <nav aria-label="Chats" className="flex h-full min-h-0 flex-col">
      <header className="flex min-h-14 flex-wrap items-center gap-1 border-b border-slate-200 px-3 dark:border-slate-700">
        <strong className="mr-auto flex items-center gap-2">
          Chats{' '}
          <span data-testid="total-unread">
            <Badge count={total} />
          </span>
        </strong>
        <Link href="/search" className="rounded p-2" aria-label="Search">
          🔍
        </Link>
        <Link href="/new" className="rounded p-2" aria-label="New chat">
          ✏️
        </Link>
        {moderator && (
          <Link href="/moderator" className="rounded p-2" aria-label="Moderation">
            🛡️
          </Link>
        )}
        <Link href="/settings" className="rounded p-2" aria-label="Settings">
          ⚙️
        </Link>
      </header>
      <ul className="min-h-0 flex-1 overflow-y-auto">
        {!ready && <Spinner label="Loading chats" />}
        {ready && chats.length === 0 && (
          <li className="p-4 text-sm text-slate-500">No chats yet. Start one with ✏️.</li>
        )}
        {chats.map((chat) => {
          const unsent = waiting.filter((e) => e.chatId === chat.chatId).at(-1);
          return (
            <li key={chat.chatId} data-testid="chat-row" data-chat-id={chat.chatId}>
              <Link
                href={chatPath(chat.chatId)}
                aria-current={chat.chatId === activeChatId}
                className={cx(
                  'flex items-center gap-3 px-3 py-2 hover:bg-slate-100 dark:hover:bg-slate-800',
                  chat.chatId === activeChatId && 'bg-sky-50 dark:bg-slate-800',
                )}
              >
                <ChatAvatar
                  name={chat.title}
                  photoFileId={chat.photoFileId}
                  online={chat.peerId ? (presence[chat.peerId]?.online ?? false) : false}
                />
                <span className="min-w-0 flex-1">
                  <span className="flex items-baseline gap-2">
                    <span className="min-w-0 flex-1 truncate font-medium">
                      {chat.title} {chat.muted && <span title="muted">🔕</span>}
                    </span>
                    {chat.last && (
                      <time className="shrink-0 text-xs text-slate-500">
                        {shortTime(chat.last.createdAt, now)}
                      </time>
                    )}
                  </span>
                  <span className="flex items-center gap-2">
                    <span className="min-w-0 flex-1 truncate text-sm text-slate-500">
                      {unsent ? `🕓 ${unsent.text ?? 'Attachment'}` : previewText(chat.last)}
                    </span>
                    <Badge count={chat.unread} muted={chat.muted} />
                  </span>
                </span>
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
};
