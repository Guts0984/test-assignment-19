import fc from 'fast-check';
import type { Change } from '../schemas/changes';
import type { Chat, Message, Self } from '../schemas/entities';
import { countUnread } from '../unread/unread';

/**
 * A tiny in-memory server for property tests. It applies random operations to two
 * chats and emits the same changes the API would, plus the truth they describe.
 */
export const ME = 1;
const CHATS = [10, 11] as const;
const SENDERS = [1, 2, 3] as const;

interface ModelChat {
  chat: Chat;
  self: Self;
  member: boolean;
  readUpTo: number;
  messages: Map<number, Message>;
  hidden: Set<number>;
  mine: Map<number, string | null>;
}

export const operation = fc.record({
  kind: fc.constantFrom(
    'send',
    'send',
    'send',
    'edit',
    'delete',
    'react',
    'hide',
    'read',
    'rename',
    'mute',
    'block',
    'leave',
    'join',
  ),
  chat: fc.constantFrom(0, 1),
  sender: fc.constantFrom(...SENDERS),
  pick: fc.nat(30),
});
export type Operation = typeof operation extends fc.Arbitrary<infer T> ? T : never;

const initialChat = (id: number): ModelChat => ({
  chat: {
    id,
    rev: 1,
    type: 'group',
    title: 'g',
    peer: null,
    photoFileId: null,
    historyVisible: true,
    slowModeSeconds: 0,
    memberCount: 3,
    lastSeq: 0,
    pinnedSeqs: [],
  },
  self: {
    chatId: id,
    rev: 1,
    role: 'member',
    mutedForever: false,
    mutedUntil: null,
    historyFromSeq: 0,
    joinedSeq: 0,
  },
  member: true,
  readUpTo: 0,
  messages: new Map(),
  hidden: new Set(),
  mine: new Map(),
});

export const runServer = (operations: readonly Operation[]) => {
  const chats = CHATS.map(initialChat);
  const blocks = new Map<number, { blocked: boolean; rev: number }>();
  const changes: Change[] = [];
  let at = 0;

  const unreadOf = (model: ModelChat) =>
    countUnread(
      [...model.messages.values()].map((m) => ({
        seq: m.seq,
        senderId: m.senderId,
        deleted: m.state === 'deleted',
      })),
      {
        userId: ME,
        readUpTo: model.readUpTo,
        historyFromSeq: model.self.historyFromSeq,
        blockedSenders: new Set([...blocks].filter(([, b]) => b.blocked).map(([id]) => id)),
        hiddenSeqs: model.hidden,
      },
    );
  const emitUnread = (model: ModelChat) => {
    at += 1;
    changes.push({
      type: 'unread',
      chatId: model.chat.id,
      count: unreadOf(model),
      upToSeq: model.chat.lastSeq,
      readUpTo: model.readUpTo,
      at,
    });
  };
  const emitMessage = (model: ModelChat, message: Message) => {
    model.messages.set(message.seq, message);
    changes.push({ type: 'message', message });
  };

  for (const model of chats) {
    changes.push({ type: 'chat', chat: model.chat }, { type: 'self', self: model.self });
    emitUnread(model);
  }

  for (const op of operations) {
    const model = chats[op.chat] as ModelChat;
    const chatId = model.chat.id;
    const existing = [...model.messages.values()];
    const target = existing[op.pick % Math.max(existing.length, 1)];
    if (op.kind === 'block') {
      if (op.sender === ME) continue;
      const rev = (blocks.get(op.sender)?.rev ?? 0) + 1;
      const blocked = !(blocks.get(op.sender)?.blocked ?? false);
      blocks.set(op.sender, { blocked, rev });
      changes.push({ type: 'block', userId: op.sender, blocked, rev });
      for (const each of chats) if (each.member) emitUnread(each);
      continue;
    }
    if (op.kind === 'join') {
      if (model.member) continue;
      model.member = true;
      model.self = { ...model.self, rev: model.self.rev + 1 };
      model.readUpTo = Math.max(model.readUpTo, model.chat.lastSeq);
      // As on the server, a (re)join delivers the chat and its current messages again.
      changes.push({ type: 'chat', chat: model.chat }, { type: 'self', self: model.self });
      for (const message of model.messages.values()) changes.push({ type: 'message', message });
      emitUnread(model);
      continue;
    }
    if (op.kind === 'send') {
      const seq = model.chat.lastSeq + 1;
      model.chat = { ...model.chat, lastSeq: seq };
      const quoted = op.pick % 3 === 0 ? target : undefined;
      const message: Message = {
        id: chatId * 1000 + seq,
        chatId,
        seq,
        senderId: op.sender,
        senderName: `u${op.sender}`,
        clientMsgId: '00000000-0000-4000-8000-000000000000',
        text: `m${seq}`,
        state: 'active',
        version: 1,
        rev: 1,
        createdAt: '2026-01-01T00:00:00.000Z',
        editedAt: null,
        replyTo: quoted
          ? {
              seq: quoted.seq,
              senderId: quoted.senderId,
              senderName: quoted.senderName,
              snippet: quoted.text,
            }
          : null,
        forwardedFrom: null,
        attachments: [],
        reactions: {},
        mentions: [],
        linkPreview: null,
      };
      model.messages.set(seq, message);
      // Changes for a chat the viewer left are not delivered.
      if (model.member) {
        changes.push({ type: 'message', message });
        emitUnread(model);
      }
      continue;
    }
    if (!model.member) continue;
    if (op.kind === 'leave') {
      model.member = false;
      model.self = { ...model.self, rev: model.self.rev + 1 };
      changes.push({ type: 'chatRemoved', chatId, rev: model.self.rev });
    } else if (op.kind === 'rename') {
      model.chat = { ...model.chat, rev: model.chat.rev + 1, title: `g${op.pick}` };
      changes.push({ type: 'chat', chat: model.chat });
    } else if (op.kind === 'mute') {
      model.self = {
        ...model.self,
        rev: model.self.rev + 1,
        mutedForever: !model.self.mutedForever,
      };
      changes.push({ type: 'self', self: model.self });
    } else if (op.kind === 'read') {
      model.readUpTo = Math.max(model.readUpTo, Math.min(op.pick, model.chat.lastSeq));
      emitUnread(model);
    } else if (target !== undefined && op.kind === 'hide') {
      model.hidden.add(target.seq);
      changes.push({ type: 'messageHidden', chatId, seq: target.seq });
      emitUnread(model);
    } else if (target !== undefined && target.state !== 'deleted') {
      const next = { ...target, rev: target.rev + 1 };
      if (op.kind === 'edit') {
        emitMessage(model, {
          ...next,
          state: 'edited',
          version: target.version + 1,
          text: `e${next.rev}`,
        });
      } else if (op.kind === 'delete') {
        emitMessage(model, {
          ...next,
          state: 'deleted',
          version: target.version + 1,
          text: null,
          replyTo: null,
        });
        emitUnread(model);
      } else {
        const emoji = op.pick % 2 === 0 ? '👍' : null;
        model.mine.set(target.seq, emoji);
        emitMessage(model, { ...next, reactions: emoji ? { [emoji]: 1 } : {} });
        changes.push({ type: 'myReaction', chatId, seq: target.seq, emoji, rev: next.rev });
      }
    }
  }
  return { changes, chats, unreadOf };
};
