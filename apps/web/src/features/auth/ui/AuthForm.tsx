import { zodResolver } from '@hookform/resolvers/zod';
import { useState, type ReactNode } from 'react';
import { useForm, type Resolver } from 'react-hook-form';
import type { z } from 'zod';
import { formErrors } from '../../../shared/lib/form-errors';
import { Button, Field, FormError, Input } from '../../../shared/ui/controls';

export interface InputSpec<Name extends string> {
  readonly name: Name;
  readonly label: string;
  readonly type: 'text' | 'email' | 'password';
  readonly autoComplete: string;
}

export interface AuthFormProps<S extends z.ZodType<object, Record<string, string>>> {
  readonly title: string;
  readonly schema: S;
  readonly inputs: readonly InputSpec<keyof z.input<S> & string>[];
  readonly submitLabel: string;
  readonly onSubmit: (values: z.output<S>) => Promise<void>;
  readonly footer?: ReactNode;
}

/** A credential form: client validation by the shared schema, server errors by field. */
export const AuthForm = <S extends z.ZodType<object, Record<string, string>>>({
  title,
  schema,
  inputs,
  submitLabel,
  onSubmit,
  footer,
}: AuthFormProps<S>) => {
  type Values = Record<string, string>;
  const [problem, setProblem] = useState<string | null>(null);
  const form = useForm<Values, unknown, z.output<S>>({
    // The shared schema validates; its output type is what the handler receives.
    resolver: zodResolver(schema) as unknown as Resolver<Values, unknown, z.output<S>>,
    defaultValues: Object.fromEntries(inputs.map((input) => [input.name, ''])),
  });
  const submit = form.handleSubmit(async (values) => {
    setProblem(null);
    try {
      await onSubmit(values);
    } catch (error) {
      const found = formErrors(
        error,
        inputs.map((input) => input.name),
      );
      for (const [name, message] of Object.entries(found.fields)) {
        form.setError(name, { message });
      }
      setProblem(found.form);
    }
  });
  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-sm flex-col justify-center gap-4 p-4">
      <h1 className="text-2xl font-bold">{title}</h1>
      <form noValidate onSubmit={(e) => void submit(e)} className="flex flex-col gap-3">
        {inputs.map((input) => (
          <Field
            key={input.name}
            label={input.label}
            error={form.formState.errors[input.name]?.message}
          >
            <Input
              type={input.type}
              autoComplete={input.autoComplete}
              {...form.register(input.name)}
            />
          </Field>
        ))}
        <FormError message={problem} />
        <Button type="submit" disabled={form.formState.isSubmitting}>
          {submitLabel}
        </Button>
      </form>
      {footer}
    </main>
  );
};
