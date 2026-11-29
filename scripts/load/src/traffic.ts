import { REACTIONS } from '@messenger/shared/messages/text';
import { visibleMessages } from '@messenger/shared/sync/view';
import type { Random } from './domain/random';
import type { VirtualDevice } from './infra/device';

/** Each action's share of the message rate. */
const SHARE = { read: 0.5, react: 0.1, edit: 0.05, remove: 0.02 } as const;
export const TICK_MS = 100;

interface Traffic {
  readonly devices: readonly VirtualDevice[];
  readonly random: Random;
  readonly messagesPerSecond: number;
}

/** A device, one of its chats and the messages it shows there. */
const somewhere = ({ devices, random }: Traffic) => {
  const device = random.pick(devices);
  if (!device) return null;
  const chatId = Number(random.pick(Object.keys(device.state().chats)) ?? 0);
  return chatId ? { device, chatId, shown: visibleMessages(device.state(), chatId) } : null;
};

const act = (traffic: Traffic, kind: 'send' | keyof typeof SHARE, serial: number) => {
  const place = somewhere(traffic);
  if (!place) return;
  const { device, chatId, shown } = place;
  const path = `/api/chats/${chatId}`;
  if (kind === 'send') {
    device.write(chatId, `load message ${serial}`);
    return;
  }
  const recent = shown.slice(-10).filter((m) => m.state !== 'deleted');
  if (kind === 'read') {
    const seq = device.state().chats[chatId]?.lastSeq ?? 0;
    if (seq > 0) void device.attempt('POST', `${path}/read`, { seq });
    return;
  }
  const own = recent.filter((m) => m.senderId === device.userId);
  const target = traffic.random.pick(kind === 'react' ? recent : own);
  if (!target) return;
  const message = `${path}/messages/${target.seq}`;
  if (kind === 'react') {
    const emoji = traffic.random.pick(REACTIONS);
    void device.attempt('PUT', `${message}/reaction`, { emoji });
  } else if (kind === 'edit') {
    const body = { text: `load edit ${serial}`, version: target.version };
    void device.attempt('PATCH', message, body);
  } else {
    void device.attempt('DELETE', `${message}?scope=everyone`);
  }
};

/** One slice of time. Fractions of an action happen with that probability. */
export const createTick = (traffic: Traffic) => {
  let serial = 0;
  const perTick = (traffic.messagesPerSecond * TICK_MS) / 1000;
  const times = (expected: number) =>
    Math.floor(expected) + (traffic.random.chance(expected % 1) ? 1 : 0);
  return () => {
    for (let i = times(perTick); i > 0; i -= 1) act(traffic, 'send', (serial += 1));
    for (const kind of ['read', 'react', 'edit', 'remove'] as const) {
      for (let i = times(perTick * SHARE[kind]); i > 0; i -= 1) act(traffic, kind, (serial += 1));
    }
  };
};
