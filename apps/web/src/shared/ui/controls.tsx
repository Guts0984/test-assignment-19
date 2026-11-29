import type { ButtonHTMLAttributes, InputHTMLAttributes, ReactNode } from 'react';
import { cx } from '../lib/classes';

type Variant = 'primary' | 'ghost' | 'danger';

const VARIANTS: Record<Variant, string> = {
  primary: 'bg-sky-600 text-white hover:bg-sky-700',
  ghost:
    'bg-transparent text-slate-700 hover:bg-slate-200 dark:text-slate-200 dark:hover:bg-slate-700',
  danger: 'bg-rose-600 text-white hover:bg-rose-700',
};

export const Button = ({
  variant = 'primary',
  className,
  type = 'button',
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { readonly variant?: Variant }) => (
  <button
    type={type}
    className={cx(
      'min-h-9 rounded-lg px-3 py-1.5 text-sm font-medium disabled:opacity-50',
      VARIANTS[variant],
      className,
    )}
    {...props}
  />
);

const FIELD =
  'w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-base dark:border-slate-600 dark:bg-slate-800';

export interface FieldProps {
  readonly label: string;
  readonly error?: string | undefined;
  readonly children: ReactNode;
}

/** A labelled control with its error right under it. */
export const Field = ({ label, error, children }: FieldProps) => (
  <label className="block">
    <span className="mb-1 block text-sm font-medium">{label}</span>
    {children}
    {error && (
      <span role="alert" className="mt-1 block text-sm text-rose-600">
        {error}
      </span>
    )}
  </label>
);

export const Input = ({ className, ...props }: InputHTMLAttributes<HTMLInputElement>) => (
  <input className={cx(FIELD, className)} {...props} />
);

export const inputClass = FIELD;

export const FormError = ({ message }: { readonly message: string | null | undefined }) =>
  message ? (
    <p
      role="alert"
      className="rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-700 dark:bg-rose-950"
    >
      {message}
    </p>
  ) : null;
