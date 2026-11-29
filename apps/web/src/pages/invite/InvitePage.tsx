import { chatViewSchema } from '@messenger/shared/schemas/api/chats';
import { invitesJoin, useInvitesPreview } from '../../shared/api/generated/invites/invites';
import { errorText } from '../../shared/lib/form-errors';
import { memberCountText } from '../../shared/lib/format';
import { navigate } from '../../shared/lib/location';
import { chatPath } from '../../shared/lib/routes';
import { useAction } from '../../shared/lib/use-action';
import { Button, FormError } from '../../shared/ui/controls';
import { Link } from '../../shared/ui/Link';
import { Screen, Spinner } from '../../shared/ui/surfaces';

export const InvitePage = ({ token }: { readonly token: string }) => {
  const preview = useInvitesPreview(token, { query: { retry: false } });
  const action = useAction();
  const join = () =>
    action.run(async () => {
      const view = chatViewSchema.parse(await invitesJoin(token));
      navigate(chatPath(view.chat.id), { replace: true });
    });
  return (
    <Screen
      title="Invitation"
      back={
        <Link href="/" aria-label="Back" className="p-2">
          ←
        </Link>
      }
    >
      <div className="mx-auto flex max-w-sm flex-col gap-3 text-center">
        {preview.isPending && <Spinner />}
        {preview.isError && <FormError message={errorText(preview.error)} />}
        {preview.data && (
          <>
            <p className="text-lg font-semibold">{preview.data.title}</p>
            <p className="text-slate-500">{memberCountText(preview.data.memberCount)}</p>
            {preview.data.alreadyMember ? (
              <Button onClick={() => navigate(chatPath(preview.data.chatId))}>Open chat</Button>
            ) : (
              <Button disabled={action.busy} onClick={() => void join()}>
                Join group
              </Button>
            )}
          </>
        )}
        <FormError message={action.problem} />
      </div>
    </Screen>
  );
};
