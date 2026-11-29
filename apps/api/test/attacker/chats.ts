import { randomUUID } from 'node:crypto';
import type { ChatView } from '@messenger/shared/schemas/api/chats';
import type { Message } from '@messenger/shared/schemas/entities';
import type { Reply } from './client';
import type { Stack } from './stack';
import { createAccount, expectStatus, signIn, type Device } from './users';

/** `n` signed-in people, spread across the api copies. */
export const people = (stack: Stack, n: number): Promise<Device[]> =>
  Promise.all(
    Array.from({ length: n }, async (_, i) =>
      signIn(stack, await createAccount(stack), { copy: i }),
    ),
  );

export interface GroupOptions {
  readonly historyVisible?: boolean;
  readonly title?: string;
}

export const createGroup = async (
  owner: Device,
  members: readonly Device[],
  options: GroupOptions = {},
): Promise<number> => {
  const reply = await owner.api.post('/api/chats/groups', {
    requestId: randomUUID(),
    title: options.title ?? 'group',
    historyVisible: options.historyVisible ?? false,
    memberIds: members.map((member) => member.user.id),
  });
  return expectStatus<ChatView>(reply, 200).chat.id;
};

export const directChat = async (from: Device, to: Device): Promise<number> => {
  const reply = await from.api.post('/api/chats/direct', { userId: to.user.id });
  return expectStatus<ChatView>(reply, 200).chat.id;
};

export interface Outgoing {
  readonly text?: string;
  readonly clientMsgId?: string;
  readonly replyToSeq?: number;
  readonly attachmentIds?: number[];
  readonly forwardFrom?: { chatId: number; seq: number };
}

export const sendRaw = (from: Device, chatId: number, message: Outgoing): Promise<Reply> =>
  from.api.post(`/api/chats/${chatId}/messages`, {
    clientMsgId: randomUUID(),
    ...message,
  });

export const send = async (
  from: Device,
  chatId: number,
  message: Outgoing | string = 'hello',
): Promise<Message> => {
  const body = typeof message === 'string' ? { text: message } : message;
  return expectStatus<{ message: Message }>(await sendRaw(from, chatId, body), 200).message;
};

export const messagePath = (chatId: number, seq: number): string =>
  `/api/chats/${chatId}/messages/${seq}`;

export const edit = (by: Device, chatId: number, seq: number, text: string, version = 1) =>
  by.api.patch(messagePath(chatId, seq), { text, version });

export const remove = (by: Device, chatId: number, seq: number, scope = 'everyone') =>
  by.api.del(`${messagePath(chatId, seq)}?scope=${scope}`);

export const react = (by: Device, chatId: number, seq: number, emoji: string) =>
  by.api.put(`${messagePath(chatId, seq)}/reaction`, { emoji });

export const read = (by: Device, chatId: number, seq: number) =>
  by.api.post(`/api/chats/${chatId}/read`, { seq });

export const removeMember = (by: Device, chatId: number, member: Device) =>
  by.api.del(`/api/chats/${chatId}/members/${member.user.id}`);

export const history = async (by: Device, chatId: number, query = ''): Promise<Message[]> => {
  const reply = await by.api.get(`/api/chats/${chatId}/messages${query}`);
  return expectStatus<{ messages: Message[] }>(reply, 200).messages;
};

export const upload = async (
  by: Device,
  bytes: Buffer,
  name = 'file.bin',
  purpose = 'attachment',
): Promise<Reply> =>
  by.api.request('POST', `/api/files?name=${encodeURIComponent(name)}&purpose=${purpose}`, {
    raw: bytes,
    headers: { 'content-type': 'application/octet-stream' },
  });

export const uploadId = async (by: Device, bytes: Buffer, name?: string): Promise<number> =>
  expectStatus<{ fileId: number }>(await upload(by, bytes, name), 201).fileId;

export const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);
