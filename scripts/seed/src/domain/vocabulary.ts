import type { Rng } from './rng';

const SYLLABLES = ['ka', 'lo', 'mi', 'ren', 'ta', 'vo', 'su', 'ne', 'dri', 'po', 'zen', 'qui'];
const COMMON = [
  'the',
  'meeting',
  'is',
  'at',
  'today',
  'tomorrow',
  'please',
  'check',
  'report',
  'ok',
  'thanks',
  'we',
  'can',
  'will',
  'send',
  'file',
  'link',
  'update',
  'team',
  'lunch',
  'done',
  'review',
  'call',
  'new',
  'release',
  'deploy',
  'bug',
  'fix',
  'design',
  'plan',
  'week',
  'morning',
  'later',
  'good',
];

/** Common words first, then synthetic ones; picking is skewed towards the front. */
export const VOCABULARY: readonly string[] = [
  ...COMMON,
  ...SYLLABLES.flatMap((a) => SYLLABLES.flatMap((b) => SYLLABLES.map((c) => `${a}${b}${c}`))),
];

export const sentence = (rng: Rng): string => {
  const length = 2 + rng.below(12);
  return Array.from({ length }, () => {
    const index = Math.floor(rng.next() ** 3 * VOCABULARY.length);
    return VOCABULARY[index] ?? 'ok';
  }).join(' ');
};
