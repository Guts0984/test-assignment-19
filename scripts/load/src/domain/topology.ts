export interface ChatPlan {
  readonly type: 'direct' | 'group';
  /** User indexes; the first one creates the chat. */
  readonly members: readonly number[];
}

/**
 * Every user gets a direct chat with a neighbour and a place in one group, so each
 * message reaches several users and the whole run shares no hot spot.
 */
export const planChats = (users: number, groupSize: number): readonly ChatPlan[] => {
  const pairs = Array.from({ length: Math.floor(users / 2) }, (_, i): ChatPlan => {
    return { type: 'direct', members: [2 * i, 2 * i + 1] };
  });
  const groups = Array.from({ length: Math.ceil(users / groupSize) }, (_, i): ChatPlan => {
    const start = Math.max(0, Math.min(i * groupSize, users - groupSize));
    const size = Math.min(groupSize, users);
    return { type: 'group', members: Array.from({ length: size }, (_, k) => start + k) };
  });
  return [...pairs, ...groups];
};
