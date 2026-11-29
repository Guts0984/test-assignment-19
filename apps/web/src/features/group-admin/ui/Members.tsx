import {
  canChangeRole,
  canManageGroup,
  canRemoveMember,
  canTransferOwnership,
} from '@messenger/shared/permissions/group';
import type { Role } from '@messenger/shared/permissions/roles';
import { useInfiniteQuery } from '@tanstack/react-query';
import { useState } from 'react';
import {
  membersAdd,
  membersList,
  membersRemove,
  membersRole,
  membersTransfer,
} from '../../../shared/api/generated/members/members';
import { useUsersSearch } from '../../../shared/api/generated/users/users';
import { useAction } from '../../../shared/lib/use-action';
import { Button, FormError, Input } from '../../../shared/ui/controls';
import { Spinner } from '../../../shared/ui/surfaces';

const AddMember = ({ chatId, onAdded }: { chatId: number; onAdded: () => void }) => {
  const [query, setQuery] = useState('');
  const valid = /^@?[a-z0-9_]{1,32}$/i.test(query);
  const found = useUsersSearch({ query }, { query: { enabled: valid } });
  const action = useAction(onAdded);
  return (
    <div className="flex flex-col gap-1">
      <Input
        aria-label="Add people by username"
        placeholder="Add people by username"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
      />
      {valid &&
        found.data?.users.map((user) => (
          <div key={user.id} className="flex items-center gap-2">
            <span className="min-w-0 flex-1 truncate">{user.username}</span>
            <Button
              disabled={action.busy}
              onClick={() =>
                void action
                  .run(() => membersAdd(chatId, { userIds: [user.id] }))
                  .then((ok) => ok && setQuery(''))
              }
            >
              Add
            </Button>
          </div>
        ))}
      <FormError message={action.problem} />
    </div>
  );
};

export interface MembersProps {
  readonly chatId: number;
  readonly me: number;
  readonly role: Role;
  /** Changes whenever membership or roles may have changed. */
  readonly revision: number;
}

export const Members = ({ chatId, me, role, revision }: MembersProps) => {
  const list = useInfiniteQuery({
    queryKey: ['members', chatId, revision],
    queryFn: ({ pageParam }) => membersList(chatId, { after: pageParam, limit: 100 }),
    initialPageParam: 0,
    getNextPageParam: (page) => page.nextAfter ?? undefined,
  });
  const action = useAction(() => list.refetch());
  const manages = canManageGroup(role).ok;
  const members = list.data?.pages.flatMap((page) => page.members) ?? [];
  return (
    <section className="flex flex-col gap-2">
      <h2 className="font-semibold">Members</h2>
      {manages && <AddMember chatId={chatId} onAdded={() => void list.refetch()} />}
      <FormError message={action.problem} />
      {list.isPending && <Spinner />}
      <ul>
        {members.map((member) => {
          const target = { role: member.role, isSelf: member.userId === me };
          return (
            <li
              key={member.userId}
              data-testid="member"
              data-username={member.username}
              className="flex flex-wrap items-center gap-1 border-b border-slate-100 py-1 dark:border-slate-800"
            >
              <span className="min-w-0 flex-1 truncate">
                {member.username}{' '}
                {member.role !== 'member' && (
                  <em className="text-xs text-slate-500">{member.role}</em>
                )}
              </span>
              {member.role === 'member' && canChangeRole(role, target, 'admin').ok && (
                <Button
                  variant="ghost"
                  onClick={() =>
                    void action.run(() => membersRole(chatId, member.userId, { role: 'admin' }))
                  }
                >
                  Make admin
                </Button>
              )}
              {member.role === 'admin' && canChangeRole(role, target, 'member').ok && (
                <Button
                  variant="ghost"
                  onClick={() =>
                    void action.run(() => membersRole(chatId, member.userId, { role: 'member' }))
                  }
                >
                  {target.isSelf ? 'Step down' : 'Remove admin'}
                </Button>
              )}
              {canTransferOwnership(role, target).ok && (
                <Button
                  variant="ghost"
                  onClick={() => {
                    if (window.confirm(`Make ${member.username} the owner?`))
                      void action.run(() => membersTransfer(chatId, { userId: member.userId }));
                  }}
                >
                  Make owner
                </Button>
              )}
              {canRemoveMember(role, target).ok && (
                <Button
                  variant="danger"
                  onClick={() => void action.run(() => membersRemove(chatId, member.userId))}
                >
                  Remove
                </Button>
              )}
            </li>
          );
        })}
      </ul>
      {list.hasNextPage && (
        <Button variant="ghost" onClick={() => void list.fetchNextPage()}>
          Show more
        </Button>
      )}
    </section>
  );
};
