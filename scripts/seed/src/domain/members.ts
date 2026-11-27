import type { SeedChat } from './chats';
import { DEMO_COUNT } from './profile';
import { createRng, mixSeed } from './rng';

export interface SeedMember {
  readonly userId: number;
  readonly role: 'owner' | 'admin' | 'member';
  readonly readUpTo: number;
  readonly mutedForever: boolean;
}

/** Roles, read markers and mutes. Demo users get unread and muted chats. */
export const chatMembers = (chat: SeedChat, seed: number): readonly SeedMember[] => {
  const rng = createRng(mixSeed(seed, 3, chat.id));
  return chat.members.map((userId, index) => {
    const demo = userId <= DEMO_COUNT;
    const behind = demo
      ? (chat.id + userId) % 3 === 0
        ? 0
        : 1 + rng.below(40)
      : rng.chance(0.15)
        ? 1 + rng.below(30)
        : 0;
    return {
      userId,
      role:
        chat.type === 'direct'
          ? 'member'
          : index === 0
            ? 'owner'
            : index <= chat.admins
              ? 'admin'
              : 'member',
      readUpTo: Math.max(0, chat.messageCount - behind),
      mutedForever: demo ? (chat.id + userId) % 7 === 0 : rng.chance(0.03),
    };
  });
};
