import { showsReaders } from '@messenger/shared/permissions/chat';
import type { Role } from '@messenger/shared/permissions/roles';
import { RULES } from '@messenger/shared/rules/constants';
import { sentSchema } from '@messenger/shared/schemas/api/messages';
import type { Message } from '@messenger/shared/schemas/entities';
import { visibleMessages } from '@messenger/shared/sync/view';
import { useQuery } from '@tanstack/react-query';
import { useCallback, useRef, useState } from 'react';
import { useReplica, useSnapshot } from '../../entities/replica';
import {
  EditDialog,
  ForwardDialog,
  messageActions,
  MessageMenu,
  ReadersDialog,
  type Action,
} from '../../features/message-actions';
import { ReportDialog } from '../../features/report';
import { Composer } from '../../features/send-message';
import { chatsPin, chatsUnpin } from '../../shared/api/generated/chats/chats';
import { membersList } from '../../shared/api/generated/members/members';
import {
  messagesReact,
  messagesRemove,
  messagesUnreact,
} from '../../shared/api/generated/messages/messages';
import { readsRead } from '../../shared/api/generated/reads/reads';
import { navigate, useLocation } from '../../shared/lib/location';
import { chatPath, numberParam } from '../../shared/lib/routes';
import { useAction } from '../../shared/lib/use-action';
import { Button, FormError } from '../../shared/ui/controls';
import { Spinner } from '../../shared/ui/surfaces';
import { ChatHeader } from '../../widgets/chat-header';
import { MessageFeed } from '../../widgets/message-feed';

type Open = {
  readonly kind: 'edit' | 'forward' | 'readers' | 'report';
  readonly message: Message;
} | null;

/** Roles of the first page of members, to know who a moderator may act on. */
const useRoles = (chatId: number, group: boolean, revision: number) => {
  const query = useQuery({
    queryKey: ['roles', chatId, revision],
    queryFn: () => membersList(chatId, { limit: 200 }),
    enabled: group,
  });
  return new Map<number, Role>(query.data?.members.map((m) => [m.userId, m.role]) ?? []);
};

export const ChatPage = ({ chatId }: { readonly chatId: number }) => {
  const replica = useReplica();
  const { state, ready } = useSnapshot();
  const { query } = useLocation();
  const slot = state.chats[chatId];
  const [reply, setReply] = useState<{ seq: number; preview: string } | null>(null);
  const [open, setOpen] = useState<Open>(null);
  const action = useAction();
  const read = useRef(0);
  const group = slot?.chat?.type === 'group';
  // Only moderators need to know the roles of authors.
  const moderates = (slot?.self?.role ?? 'member') !== 'member';
  const roles = useRoles(chatId, group && moderates, slot?.chat?.rev ?? 0);
  const marker = slot?.unread?.readUpTo ?? 0;

  const markRead = useCallback(
    (seq: number) => {
      if (seq <= Math.max(marker, read.current)) return;
      read.current = seq;
      readsRead(chatId, { seq }).catch(() => (read.current = 0));
    },
    [chatId, marker],
  );
  const react = (message: Message, emoji: string | null) =>
    void action.run(async () => {
      const done = emoji
        ? await messagesReact(chatId, message.seq, { emoji: emoji as never })
        : await messagesUnreact(chatId, message.seq);
      const { message: updated } = sentSchema.parse(done);
      await replica.apply([
        { type: 'message', message: updated },
        { type: 'myReaction', chatId, seq: message.seq, emoji, rev: updated.rev },
      ]);
    });
  const act = (message: Message, chosen: Exclude<Action, 'react'>) => {
    if (chosen === 'reply') {
      setReply({ seq: message.seq, preview: message.text ?? 'Attachment' });
    } else if (chosen === 'pin') void action.run(() => chatsPin(chatId, message.seq));
    else if (chosen === 'unpin') void action.run(() => chatsUnpin(chatId, message.seq));
    else if (chosen === 'deleteForMe') {
      void action.run(async () => {
        await messagesRemove(chatId, message.seq, { scope: 'me' });
        await replica.apply([{ type: 'messageHidden', chatId, seq: message.seq }]);
      });
    } else if (chosen === 'deleteForEveryone') {
      if (window.confirm('Delete this message for everyone?')) {
        void action.run(() => messagesRemove(chatId, message.seq, { scope: 'everyone' }));
      }
    } else setOpen({ kind: chosen, message });
  };

  if (!slot?.chat || !slot.self || slot.self.rev <= slot.removedRev) {
    return (
      <div className="p-4">
        {ready ? <p role="alert">This chat is not available.</p> : <Spinner />}
        <Button variant="ghost" onClick={() => navigate('/')}>
          Back to chats
        </Button>
      </div>
    );
  }
  const { chat, self } = slot;
  const held = new Map(visibleMessages(state, chatId).map((m) => [m.seq, m]));
  const closed = chat.peer !== null && state.blocks[chat.peer.userId]?.blocked === true;

  return (
    <div className="flex h-full min-h-0 flex-col">
      <ChatHeader chatId={chatId} />
      {chat.pinnedSeqs.length > 0 && (
        <div
          data-testid="pinned"
          className="flex gap-2 overflow-x-auto border-b border-slate-200 px-2 py-1 text-sm dark:border-slate-700"
        >
          📌
          {chat.pinnedSeqs.map((seq) => (
            <button
              key={seq}
              type="button"
              className="max-w-48 shrink-0 truncate underline"
              onClick={() => navigate(chatPath(chatId, seq))}
            >
              {held.get(seq)?.text ?? `Message ${seq}`}
            </button>
          ))}
        </div>
      )}
      <MessageFeed
        key={chatId}
        chatId={chatId}
        jumpTo={numberParam(query, 'msg')}
        onSeen={markRead}
        onReact={react}
        menu={(message, mine) => (
          <MessageMenu
            mine={mine}
            actions={messageActions(
              message,
              {
                userId: state.userId,
                role: self.role,
                chatType: chat.type,
                authorRole: roles.get(message.senderId) ?? 'member',
                pinned: chat.pinnedSeqs.includes(message.seq),
                showsReaders: showsReaders(chat.memberCount, RULES.readReceiptMaxMembers),
              },
              Date.now(),
            )}
            onAction={(chosen) => act(message, chosen)}
            onReact={(emoji) => react(message, emoji)}
          />
        )}
      />
      <FormError message={action.problem} />
      {closed ? (
        <p className="border-t border-slate-200 p-3 text-center text-sm dark:border-slate-700">
          Unblock this user to send messages.
        </p>
      ) : (
        <Composer
          chatId={chatId}
          group={chat.type === 'group'}
          reply={reply}
          onCancelReply={() => setReply(null)}
        />
      )}
      {open?.kind === 'edit' && <EditDialog message={open.message} onClose={() => setOpen(null)} />}
      {open?.kind === 'forward' && (
        <ForwardDialog message={open.message} onClose={() => setOpen(null)} />
      )}
      {open?.kind === 'readers' && (
        <ReadersDialog chatId={chatId} seq={open.message.seq} onClose={() => setOpen(null)} />
      )}
      {open?.kind === 'report' && (
        <ReportDialog subject={{ chatId, seq: open.message.seq }} onClose={() => setOpen(null)} />
      )}
    </div>
  );
};
