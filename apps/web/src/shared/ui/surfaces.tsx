import { useEffect, useRef, type ReactNode } from 'react';
import { cx } from '../lib/classes';
import { Button } from './controls';

export const Avatar = ({
  name,
  online,
  photo,
}: {
  readonly name: string;
  readonly online?: boolean;
  readonly photo?: string | undefined;
}) => (
  <span className="relative inline-flex size-10 shrink-0 items-center justify-center rounded-full bg-sky-100 font-semibold text-sky-800 dark:bg-sky-900 dark:text-sky-100">
    {photo ? (
      <img src={photo} alt="" className="size-10 rounded-full object-cover" />
    ) : (
      (Array.from(name)[0]?.toUpperCase() ?? '?')
    )}
    {online && (
      <span
        title="online"
        className="absolute right-0 bottom-0 size-3 rounded-full border-2 border-white bg-emerald-500 dark:border-slate-900"
      />
    )}
  </span>
);

export const Spinner = ({ label = 'Loading' }: { readonly label?: string }) => (
  <p role="status" className="p-4 text-center text-sm text-slate-500">
    {label}…
  </p>
);

export const Badge = ({ count, muted }: { readonly count: number; readonly muted?: boolean }) =>
  count > 0 ? (
    <span
      data-testid="unread"
      className={cx(
        'inline-flex min-w-5 justify-center rounded-full px-1.5 text-xs font-semibold text-white',
        muted ? 'bg-slate-400' : 'bg-sky-600',
      )}
    >
      {count}
    </span>
  ) : null;

/** A modal dialog; closes with Escape or the close button. */
export const Dialog = ({
  title,
  onClose,
  children,
}: {
  readonly title: string;
  readonly onClose: () => void;
  readonly children: ReactNode;
}) => {
  const ref = useRef<HTMLDialogElement>(null);
  const opener = useRef<Element | null>(null);
  useEffect(() => {
    opener.current ??= document.activeElement;
    if (!ref.current?.open) ref.current?.showModal();
    // Closing gives the keyboard back to whatever opened the dialog.
    return () => {
      const from = opener.current;
      if (from instanceof HTMLElement && from.isConnected) from.focus();
    };
  }, []);
  return (
    <dialog
      ref={ref}
      onClose={onClose}
      aria-label={title}
      className="m-auto w-[min(92vw,28rem)] rounded-xl bg-white p-4 text-slate-900 shadow-xl backdrop:bg-black/40 dark:bg-slate-800 dark:text-slate-100"
    >
      <div className="mb-3 flex items-center justify-between gap-2">
        <h2 className="text-lg font-semibold">{title}</h2>
        <Button variant="ghost" onClick={onClose} aria-label="Close">
          ✕
        </Button>
      </div>
      {children}
    </dialog>
  );
};

export const Screen = ({
  title,
  back,
  actions,
  children,
}: {
  readonly title: ReactNode;
  readonly back?: ReactNode;
  readonly actions?: ReactNode;
  readonly children: ReactNode;
}) => (
  <section className="flex h-full min-h-0 min-w-0 flex-col">
    <header className="flex min-h-14 items-center gap-2 border-b border-slate-200 px-3 dark:border-slate-700">
      {back}
      <h1 className="min-w-0 flex-1 truncate text-lg font-semibold">{title}</h1>
      {actions}
    </header>
    <div className="min-h-0 flex-1 overflow-y-auto p-4">{children}</div>
  </section>
);
