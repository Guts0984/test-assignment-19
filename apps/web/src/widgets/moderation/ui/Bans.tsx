import { useState } from 'react';
import {
  moderationBan,
  moderationUnban,
  useModerationUsers,
} from '../../../shared/api/generated/moderation/moderation';
import { useAction } from '../../../shared/lib/use-action';
import { Button, FormError, Input } from '../../../shared/ui/controls';

export const Bans = () => {
  const [query, setQuery] = useState('');
  const valid = /^@?[a-z0-9_]{1,32}$/i.test(query);
  const users = useModerationUsers({ query }, { query: { enabled: valid } });
  const action = useAction(() => users.refetch());
  return (
    <section data-testid="bans" className="flex flex-col gap-2">
      <h2 className="font-semibold">Block users in the service</h2>
      <Input
        aria-label="Find a user"
        placeholder="Find a user by username"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
      />
      <FormError message={action.problem} />
      {valid &&
        users.data?.users.map((user) => (
          <div
            key={user.id}
            data-testid="moderated-user"
            data-username={user.username}
            className="flex items-center gap-2"
          >
            <span className="min-w-0 flex-1 truncate">
              {user.username}
              {user.bannedAt && <em className="text-rose-600"> banned</em>}
            </span>
            {!user.isModerator &&
              (user.bannedAt ? (
                <Button
                  variant="ghost"
                  onClick={() => void action.run(() => moderationUnban(user.id))}
                >
                  Unban
                </Button>
              ) : (
                <Button
                  variant="danger"
                  onClick={() => void action.run(() => moderationBan(user.id))}
                >
                  Ban
                </Button>
              ))}
          </div>
        ))}
    </section>
  );
};
