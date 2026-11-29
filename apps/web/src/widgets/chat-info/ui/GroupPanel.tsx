import { canManageGroup } from '@messenger/shared/permissions/group';
import type { Chat, Self } from '@messenger/shared/schemas/entities';
import { useFileUrl } from '../../../entities/file';
import { GroupSettings, Invites, Members } from '../../../features/group-admin';
import { membersLeave } from '../../../shared/api/generated/members/members';
import { navigate } from '../../../shared/lib/location';
import { useAction } from '../../../shared/lib/use-action';
import { Button, FormError } from '../../../shared/ui/controls';

const Photo = ({ fileId }: { readonly fileId: number }) => {
  const link = useFileUrl(fileId, 'original');
  return link.data ? (
    <img src={link.data} alt="Group photo" className="size-24 rounded-full object-cover" />
  ) : null;
};

export interface GroupPanelProps {
  readonly chat: Chat;
  readonly self: Self;
  readonly me: number;
  /** Asks the device to fetch the change just made. */
  readonly onChanged: () => void;
}

export const GroupPanel = ({ chat, self, me, onChanged }: GroupPanelProps) => {
  const leave = useAction();
  const manages = canManageGroup(self.role).ok;
  return (
    <div className="mx-auto flex max-w-lg flex-col gap-6">
      {chat.photoFileId !== null && <Photo fileId={chat.photoFileId} />}
      {manages && <GroupSettings chat={chat} onChanged={onChanged} />}
      <Members chatId={chat.id} me={me} role={self.role} revision={chat.rev} />
      {manages && <Invites chatId={chat.id} />}
      <Button
        variant="danger"
        disabled={leave.busy}
        onClick={() => {
          if (window.confirm('Leave this group?'))
            void leave.run(() => membersLeave(chat.id)).then((ok) => ok && navigate('/'));
        }}
      >
        Leave group
      </Button>
      <FormError message={leave.problem} />
    </div>
  );
};
