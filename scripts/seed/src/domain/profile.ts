export interface Profile {
  readonly users: number;
  readonly directChats: number;
  /** Including the big group. */
  readonly groups: number;
  readonly messages: number;
  readonly bigGroupMembers: number;
  readonly bigGroupMessages: number;
  /** Groups and direct chats each demo user is forced into. */
  readonly demoGroups: number;
  readonly demoDirects: number;
}

export const PROFILES: Readonly<Record<'full' | 'small', Profile>> = Object.freeze({
  full: {
    users: 100_000,
    directChats: 200_000,
    groups: 5_000,
    messages: 10_000_000,
    bigGroupMembers: 10_000,
    bigGroupMessages: 1_000_000,
    demoGroups: 25,
    demoDirects: 30,
  },
  small: {
    users: 2_000,
    directChats: 2_000,
    groups: 60,
    messages: 60_000,
    bigGroupMembers: 1_000,
    bigGroupMessages: 10_000,
    demoGroups: 25,
    demoDirects: 30,
  },
});

export const DEMO_USERS = ['alice', 'bob', 'carol', 'dave', 'erin'] as const;
export const MODERATOR = 'moderator';
export const DEMO_COUNT = DEMO_USERS.length;
export const MODERATOR_ID = DEMO_COUNT + 1;
export const BIG_GROUP_ID = 1;

export const usernameOf = (userId: number): string =>
  DEMO_USERS[userId - 1] ?? (userId === MODERATOR_ID ? MODERATOR : `user${userId}`);

export const emailOf = (userId: number): string => `${usernameOf(userId)}@seed.test`;
