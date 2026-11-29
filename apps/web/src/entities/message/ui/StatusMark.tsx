import type { SenderState } from '@messenger/shared/message-state/sender';

const MARKS: Record<SenderState, string> = {
  sending: '🕓',
  sent: '✓',
  delivered: '✓✓',
  read: '✓✓',
  failed: '⚠',
};

export const StatusMark = ({ status }: { readonly status: SenderState }) => (
  <span
    data-testid="status"
    data-status={status}
    title={status}
    aria-label={status}
    className={
      status === 'read' ? 'text-sky-600' : status === 'failed' ? 'text-rose-600' : 'text-slate-500'
    }
  >
    {MARKS[status]}
  </span>
);
