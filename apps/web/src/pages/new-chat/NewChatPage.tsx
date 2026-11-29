import { zodResolver } from '@hookform/resolvers/zod';
import { chatViewSchema } from '@messenger/shared/schemas/api/chats';
import { storableText } from '@messenger/shared/schemas/api/common';
import type { UserSummary } from '@messenger/shared/schemas/api/users';
import { useRef, useState } from 'react';
import { useForm } from 'react-hook-form';
import { z } from 'zod';
import { chatsDirect, chatsGroup } from '../../shared/api/generated/chats/chats';
import { useUsersSearch } from '../../shared/api/generated/users/users';
import { formErrors } from '../../shared/lib/form-errors';
import { navigate } from '../../shared/lib/location';
import { chatPath } from '../../shared/lib/routes';
import { useAction } from '../../shared/lib/use-action';
import { uuid } from '../../shared/lib/uuid';
import { Button, Field, FormError, Input } from '../../shared/ui/controls';
import { Link } from '../../shared/ui/Link';
import { Screen } from '../../shared/ui/surfaces';

const schema = z.object({
  title: storableText(100).refine((v) => v.trim().length > 0, { error: 'Enter a name' }),
  historyVisible: z.boolean(),
});

export const NewChatPage = () => {
  const [query, setQuery] = useState('');
  const [members, setMembers] = useState<readonly UserSummary[]>([]);
  const [problem, setProblem] = useState<string | null>(null);
  const requestId = useRef(uuid());
  const valid = /^@?[a-z0-9_]{1,32}$/i.test(query);
  const found = useUsersSearch({ query }, { query: { enabled: valid } });
  const action = useAction();
  const open = (chatId: number) => navigate(chatPath(chatId));
  const message = (userId: number) =>
    void action.run(async () => open(chatViewSchema.parse(await chatsDirect({ userId })).chat.id));
  const form = useForm({
    resolver: zodResolver(schema),
    defaultValues: { title: '', historyVisible: false },
  });
  const create = form.handleSubmit(async (values) => {
    setProblem(null);
    try {
      const view = await chatsGroup({
        requestId: requestId.current,
        ...values,
        memberIds: members.map((m) => m.id),
      });
      requestId.current = uuid();
      open(chatViewSchema.parse(view).chat.id);
    } catch (error) {
      const failed = formErrors(error, ['title']);
      if (failed.fields['title']) form.setError('title', { message: failed.fields['title'] });
      setProblem(failed.form);
    }
  });
  return (
    <Screen
      title="New chat"
      back={
        <Link href="/" aria-label="Back" className="p-2">
          ←
        </Link>
      }
    >
      <div className="mx-auto flex max-w-lg flex-col gap-4">
        <Field
          label="Find people by username"
          error={query && !valid ? 'Letters, digits or underscores' : undefined}
        >
          <Input value={query} onChange={(e) => setQuery(e.target.value.trim())} />
        </Field>
        <FormError message={action.problem} />
        {valid && found.data?.users.length === 0 && <p className="text-sm">Nobody found.</p>}
        <ul>
          {valid &&
            found.data?.users.map((user) => (
              <li
                key={user.id}
                data-testid="user-result"
                data-username={user.username}
                className="flex items-center gap-2 py-1"
              >
                <span className="min-w-0 flex-1 truncate">{user.username}</span>
                <Button onClick={() => message(user.id)}>Message</Button>
                <Button
                  variant="ghost"
                  onClick={() =>
                    setMembers((all) => (all.some((m) => m.id === user.id) ? all : [...all, user]))
                  }
                >
                  Add to group
                </Button>
              </li>
            ))}
        </ul>
        <h2 className="font-semibold">New group</h2>
        <ul className="flex flex-wrap gap-1">
          {members.map((member) => (
            <li key={member.id} className="rounded bg-slate-200 px-2 text-sm dark:bg-slate-700">
              {member.username}
              <button
                type="button"
                aria-label={`Remove ${member.username}`}
                className="ml-1"
                onClick={() => setMembers((all) => all.filter((m) => m.id !== member.id))}
              >
                ✕
              </button>
            </li>
          ))}
        </ul>
        <form noValidate onSubmit={(e) => void create(e)} className="flex flex-col gap-2">
          <Field label="Group name" error={form.formState.errors.title?.message}>
            <Input {...form.register('title')} />
          </Field>
          <label className="flex items-center gap-2">
            <input type="checkbox" {...form.register('historyVisible')} /> New members see earlier
            messages
          </label>
          <Button type="submit" disabled={form.formState.isSubmitting}>
            Create group
          </Button>
          <FormError message={problem} />
        </form>
      </div>
    </Screen>
  );
};
