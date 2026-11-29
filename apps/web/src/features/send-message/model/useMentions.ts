import { useMembersList } from '../../../shared/api/generated/members/members';
import { suggestions } from './mention';

/** Members whose name continues what was typed after `@`; nothing when not typing one. */
export const useMentions = (chatId: number, typed: string | null): readonly string[] => {
  const list = useMembersList(
    chatId,
    { limit: 10, ...(typed ? { prefix: typed } : {}) },
    { query: { enabled: typed !== null } },
  );
  if (typed === null) return [];
  return suggestions(list.data?.members.map((member) => member.username) ?? [], typed);
};
