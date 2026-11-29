import { zodResolver } from '@hookform/resolvers/zod';
import { storableText } from '@messenger/shared/schemas/api/common';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { z } from 'zod';
import { reportsCreate } from '../../../shared/api/generated/reports/reports';
import { errorText } from '../../../shared/lib/form-errors';
import { Button, Field, FormError, inputClass } from '../../../shared/ui/controls';
import { Dialog } from '../../../shared/ui/surfaces';

const schema = z.object({
  reason: storableText(1000).refine((v) => v.trim().length > 0, { error: 'Describe the problem' }),
});

export type ReportSubject =
  { readonly userId: number } | { readonly chatId: number; readonly seq: number };

export const ReportDialog = ({
  subject,
  onClose,
}: {
  readonly subject: ReportSubject;
  readonly onClose: () => void;
}) => {
  const [problem, setProblem] = useState<string | null>(null);
  const [sent, setSent] = useState(false);
  const form = useForm({ resolver: zodResolver(schema), defaultValues: { reason: '' } });
  const submit = form.handleSubmit(async ({ reason }) => {
    try {
      await reportsCreate({ ...subject, reason });
      setSent(true);
    } catch (error) {
      setProblem(errorText(error));
    }
  });
  return (
    <Dialog title="Report" onClose={onClose}>
      {sent ? (
        <p>Thank you. A moderator will look at it.</p>
      ) : (
        <form onSubmit={(e) => void submit(e)} className="flex flex-col gap-2">
          <Field label="What is wrong?" error={form.formState.errors.reason?.message}>
            <textarea className={inputClass} rows={3} {...form.register('reason')} />
          </Field>
          <FormError message={problem} />
          <Button type="submit" disabled={form.formState.isSubmitting}>
            Send report
          </Button>
        </form>
      )}
    </Dialog>
  );
};
