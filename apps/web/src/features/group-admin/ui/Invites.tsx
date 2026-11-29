import { zodResolver } from '@hookform/resolvers/zod';
import { createdInviteSchema } from '@messenger/shared/schemas/api/chats';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import {
  invitesCreate,
  invitesRevoke,
  useInvitesList,
} from '../../../shared/api/generated/invites/invites';
import { errorText } from '../../../shared/lib/form-errors';
import { fullTime } from '../../../shared/lib/format';
import { useAction } from '../../../shared/lib/use-action';
import { Button, Field, FormError, Input } from '../../../shared/ui/controls';
import { inviteExpiry, inviteFormSchema } from '../model/invite';

export const Invites = ({ chatId }: { readonly chatId: number }) => {
  const list = useInvitesList(chatId);
  const [link, setLink] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const action = useAction(() => list.refetch());
  const form = useForm({
    resolver: zodResolver(inviteFormSchema),
    defaultValues: { maxUses: 10, hours: 24 },
  });
  const create = form.handleSubmit(async ({ maxUses, hours }) => {
    setProblem(null);
    try {
      const reply = await invitesCreate(chatId, {
        maxUses,
        expiresAt: inviteExpiry(hours, Date.now()),
      });
      const invite = createdInviteSchema.parse(reply);
      // The address this browser uses, so the link works where it was made.
      setLink(`${window.location.origin}/invite/${invite.token}`);
      await list.refetch();
    } catch (error) {
      setProblem(errorText(error));
    }
  });
  return (
    <section className="flex flex-col gap-2">
      <h2 className="font-semibold">Invite links</h2>
      <form noValidate onSubmit={(e) => void create(e)} className="flex flex-col gap-2">
        <Field label="Number of uses" error={form.formState.errors.maxUses?.message}>
          <Input type="number" inputMode="numeric" {...form.register('maxUses')} />
        </Field>
        <Field label="Valid for (hours)" error={form.formState.errors.hours?.message}>
          <Input type="number" inputMode="decimal" step="any" {...form.register('hours')} />
        </Field>
        <Button type="submit">Create link</Button>
        <FormError message={problem} />
      </form>
      {link && (
        <p className="rounded bg-emerald-50 p-2 text-sm break-all dark:bg-emerald-950">
          Copy it now, it is shown only once: <span data-testid="invite-link">{link}</span>
        </p>
      )}
      <ul>
        {list.data?.invites.map((invite) => (
          <li key={invite.id} className="flex flex-wrap items-center gap-2 text-sm">
            <span className="min-w-0 flex-1">
              {invite.uses}/{invite.maxUses} used, until {fullTime(invite.expiresAt)}
              {invite.revoked ? ' (revoked)' : ''}
            </span>
            {!invite.revoked && (
              <Button
                variant="ghost"
                onClick={() => void action.run(() => invitesRevoke(chatId, invite.id))}
              >
                Revoke
              </Button>
            )}
          </li>
        ))}
      </ul>
      <FormError message={action.problem} />
    </section>
  );
};
