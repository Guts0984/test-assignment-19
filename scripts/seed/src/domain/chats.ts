import { BIG_GROUP_ID, DEMO_COUNT, MODERATOR_ID, type Profile } from './profile';
import { createRng, mixSeed, type Rng } from './rng';

export interface SeedChat {
  readonly id: number;
  readonly type: 'direct' | 'group';
  /** For groups the first member is the owner. */
  readonly members: readonly number[];
  readonly admins: number;
  readonly messageCount: number;
  /** Messages before this chat's first one, for deterministic message ids. */
  readonly idOffset: number;
  readonly historyVisible: boolean;
}

const range = (from: number, length: number): number[] =>
  Array.from({ length }, (_, i) => from + i);

const sample = (rng: Rng, users: number, size: number, include: readonly number[]): number[] => {
  const chosen = new Set(include);
  while (chosen.size < size) chosen.add(1 + rng.below(users));
  return [...chosen];
};

type Draft = Pick<SeedChat, 'type' | 'members' | 'admins' | 'historyVisible'>;

const groupDrafts = (profile: Profile, rng: Rng): Draft[] =>
  range(0, profile.groups - 1).map((index) => {
    const demos = index < profile.demoGroups ? range(1, DEMO_COUNT) : [];
    // Mostly small groups, with a long tail.
    const size = 3 + Math.floor(rng.next() ** 3 * 120);
    const members = sample(rng, profile.users, Math.max(size, demos.length + 1), demos);
    // Demo users own some groups, so their admin screens have data.
    const owner = demos[index % (DEMO_COUNT * 2)] ?? members[0] ?? 1;
    return {
      type: 'group' as const,
      members: [owner, ...members.filter((id) => id !== owner)],
      admins: Math.min(members.length - 1, 1 + rng.below(2)),
      historyVisible: rng.chance(0.5),
    };
  });

const directDrafts = (profile: Profile, rng: Rng): Draft[] => {
  const pairs = new Set<string>();
  const drafts: Draft[] = [];
  const add = (a: number, b: number): void => {
    const [low, high] = a < b ? [a, b] : [b, a];
    const key = `${low}:${high}`;
    if (low === high || pairs.has(key)) return;
    pairs.add(key);
    drafts.push({ type: 'direct', members: [low, high], admins: 0, historyVisible: true });
  };
  for (const demo of range(1, DEMO_COUNT)) {
    for (const other of range(1, DEMO_COUNT)) add(demo, other);
    const target = drafts.length + profile.demoDirects - (DEMO_COUNT - 1);
    while (drafts.length < target)
      add(demo, MODERATOR_ID + 1 + rng.below(profile.users - MODERATOR_ID));
  }
  while (drafts.length < profile.directChats) {
    add(1 + rng.below(profile.users), 1 + rng.below(profile.users));
  }
  return drafts;
};

/** Splits `total` by weight, at least one each, summing exactly to `total`. */
export const apportion = (total: number, weights: readonly number[]): number[] => {
  const spare = total - weights.length;
  if (spare < 0) throw new Error('fewer messages than chats');
  const sum = weights.reduce((a, b) => a + b, 0);
  const shares = weights.map((weight) => Math.floor((spare * weight) / sum));
  let left = spare - shares.reduce((a, b) => a + b, 0);
  return shares.map((share) => {
    const extra = left > 0 ? 1 : 0;
    left -= extra;
    return 1 + share + extra;
  });
};

export const buildChats = (profile: Profile, seed: number): readonly SeedChat[] => {
  const rng = createRng(mixSeed(seed, 1));
  const big: Draft = {
    type: 'group',
    members: range(1, profile.bigGroupMembers),
    admins: 3,
    historyVisible: true,
  };
  const rest = [...groupDrafts(profile, rng), ...directDrafts(profile, rng)];
  const weights = rest.map((draft) =>
    draft.type === 'group'
      ? (4 + draft.members.length) * (0.2 + rng.next() * 3)
      : 0.2 + rng.next() ** 2 * 6,
  );
  // Direct chats get 55% of the ordinary messages.
  const sumOf = (type: Draft['type']): number =>
    weights.reduce((sum, w, i) => (rest[i]?.type === type ? sum + w : sum), 0);
  const scale = { direct: 0.55 / sumOf('direct'), group: 0.45 / sumOf('group') };
  const counts = apportion(
    profile.messages - profile.bigGroupMessages,
    rest.map((draft, i) => (weights[i] ?? 0) * scale[draft.type]),
  );
  let idOffset = 0;
  return [big, ...rest].map((draft, index) => {
    const messageCount = index === 0 ? profile.bigGroupMessages : (counts[index - 1] ?? 0);
    const chat = { ...draft, id: BIG_GROUP_ID + index, messageCount, idOffset };
    idOffset += messageCount;
    return chat;
  });
};
