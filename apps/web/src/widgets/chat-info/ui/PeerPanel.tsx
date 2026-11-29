import { useState } from 'react';
import { useWatchedPresence } from '../../../entities/presence';
import { useSnapshot } from '../../../entities/replica';
import { ReportDialog } from '../../../features/report';
import { blocksBlock, blocksUnblock } from '../../../shared/api/generated/blocks/blocks';
import { useUsersProfile } from '../../../shared/api/generated/users/users';
import { fullTime } from '../../../shared/lib/format';
import { useAction } from '../../../shared/lib/use-action';
import { Button, FormError } from '../../../shared/ui/controls';
import { Avatar } from '../../../shared/ui/surfaces';

/** The other person of a direct chat: profile, blocking and reporting. */
export const PeerPanel = ({
  userId,
  username,
}: {
  readonly userId: number;
  readonly username: string;
}) => {
  const { state } = useSnapshot();
  const profile = useUsersProfile(userId);
  const live = useWatchedPresence([userId])[userId];
  const lastSeenAt = live ? live.lastSeenAt : profile.data?.lastSeenAt;
  const action = useAction();
  const [reporting, setReporting] = useState(false);
  const blocked = state.blocks[userId]?.blocked === true;
  return (
    <section className="flex flex-col gap-3">
      <div className="flex items-center gap-3">
        <Avatar name={username} />
        <div>
          <p className="font-semibold">{username}</p>
          {(live?.online || lastSeenAt) && (
            <p className="text-sm text-slate-500">
              {lastSeenAt && !live?.online ? `last seen ${fullTime(lastSeenAt)}` : 'online'}
            </p>
          )}
        </div>
      </div>
      <Button
        variant={blocked ? 'primary' : 'danger'}
        disabled={action.busy}
        onClick={() =>
          void action.run(() => (blocked ? blocksUnblock(userId) : blocksBlock(userId)))
        }
      >
        {blocked ? 'Unblock' : 'Block'}
      </Button>
      <Button variant="ghost" onClick={() => setReporting(true)}>
        Report user
      </Button>
      <FormError message={action.problem} />
      {reporting && <ReportDialog subject={{ userId }} onClose={() => setReporting(false)} />}
    </section>
  );
};
