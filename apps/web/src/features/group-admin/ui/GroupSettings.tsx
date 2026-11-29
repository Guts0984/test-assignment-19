import { zodResolver } from '@hookform/resolvers/zod';
import { storableText } from '@messenger/shared/schemas/api/common';
import type { Chat } from '@messenger/shared/schemas/entities';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { z } from 'zod';
import { chatsUpdate } from '../../../shared/api/generated/chats/chats';
import { uploadFile } from '../../../shared/api/upload';
import { formErrors } from '../../../shared/lib/form-errors';
import { useAction } from '../../../shared/lib/use-action';
import { Button, Field, FormError, Input, inputClass } from '../../../shared/ui/controls';

const schema = z.object({
  title: storableText(100).refine((v) => v.trim().length > 0, { error: 'Enter a name' }),
});

const SLOW_MODES = [0, 5, 10, 30, 60, 300, 900, 3600];

export const GroupSettings = ({
  chat,
  onChanged,
}: {
  readonly chat: Chat;
  readonly onChanged: () => void;
}) => {
  const [problem, setProblem] = useState<string | null>(null);
  const action = useAction(onChanged);
  const form = useForm({ resolver: zodResolver(schema), values: { title: chat.title ?? '' } });
  const rename = form.handleSubmit(async (values) => {
    setProblem(null);
    try {
      await chatsUpdate(chat.id, values);
      onChanged();
    } catch (error) {
      const found = formErrors(error, ['title']);
      if (found.fields['title']) form.setError('title', { message: found.fields['title'] });
      setProblem(found.form);
    }
  });
  const photo = (file: File) =>
    action.run(async () => {
      const uploaded = await uploadFile(file, file.name, 'chatPhoto');
      await chatsUpdate(chat.id, { photoFileId: uploaded.fileId });
    });
  return (
    <section className="flex flex-col gap-3">
      <h2 className="font-semibold">Group settings</h2>
      <form noValidate onSubmit={(e) => void rename(e)} className="flex flex-col gap-2">
        <Field label="Name" error={form.formState.errors.title?.message}>
          <Input {...form.register('title')} />
        </Field>
        <Button type="submit">Save name</Button>
        <FormError message={problem} />
      </form>
      <Field label="Photo">
        <input
          type="file"
          accept="image/png,image/jpeg,image/gif,image/webp"
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) void photo(file);
          }}
        />
      </Field>
      <label className="flex items-center gap-2">
        <input
          type="checkbox"
          checked={chat.historyVisible}
          disabled={action.busy}
          onChange={(e) =>
            void action.run(() => chatsUpdate(chat.id, { historyVisible: e.target.checked }))
          }
        />
        New members see earlier messages
      </label>
      <Field label="Slow mode">
        <select
          className={inputClass}
          value={chat.slowModeSeconds}
          onChange={(e) =>
            void action.run(() => chatsUpdate(chat.id, { slowModeSeconds: Number(e.target.value) }))
          }
        >
          {[...new Set([...SLOW_MODES, chat.slowModeSeconds])]
            .sort((a, b) => a - b)
            .map((seconds) => (
              <option key={seconds} value={seconds}>
                {seconds === 0 ? 'Off' : `One message every ${seconds} s`}
              </option>
            ))}
        </select>
      </Field>
      <FormError message={action.problem} />
    </section>
  );
};
