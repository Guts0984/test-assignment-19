import type { Presence, ServerPayload } from '@messenger/shared/schemas/socket';
import { createStore } from '../../../shared/lib/store';

export interface Typist {
  readonly userId: number;
  readonly username: string;
  readonly until: number;
}

export const presenceStore = createStore<Readonly<Record<number, Presence>>>({});
export const typingStore = createStore<Readonly<Record<number, readonly Typist[]>>>({});

/**
 * Everyone any screen part shows, newest part first, so that the open chat keeps its
 * peer when the server's limit cuts the list.
 */
export const watchedIds = (
  groups: readonly (readonly number[])[],
  limit: number,
): readonly number[] => [...new Set(groups.toReversed().flat())].slice(0, limit);

export const addTypist = (
  all: Readonly<Record<number, readonly Typist[]>>,
  event: ServerPayload<'typing'>,
  now: number,
): Readonly<Record<number, readonly Typist[]>> => {
  const others = (all[event.chatId] ?? []).filter(
    (t) => t.userId !== event.userId && t.until > now,
  );
  const typist = {
    userId: event.userId,
    username: event.username,
    until: now + event.expiresInMs,
  };
  return { ...all, [event.chatId]: [...others, typist] };
};

export const typingText = (typists: readonly Typist[], now: number): string => {
  const active = typists.filter((t) => t.until > now).map((t) => t.username);
  if (active.length === 0) return '';
  if (active.length === 1) return `${active[0]} is typing…`;
  return active.length === 2 ? `${active.join(' and ')} are typing…` : 'Several people are typing…';
};
