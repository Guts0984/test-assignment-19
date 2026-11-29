import { REACTIONS } from '@messenger/shared/messages/text';
import { useState } from 'react';
import { Button } from '../../../shared/ui/controls';
import { Dialog } from '../../../shared/ui/surfaces';
import type { Action } from '../model/allowed';

const LABELS: Record<Exclude<Action, 'react'>, string> = {
  reply: 'Reply',
  forward: 'Forward',
  edit: 'Edit',
  pin: 'Pin',
  unpin: 'Unpin',
  readers: 'Who read it',
  report: 'Report',
  deleteForMe: 'Delete for me',
  deleteForEveryone: 'Delete for everyone',
};

export interface MessageMenuProps {
  readonly actions: readonly Action[];
  readonly mine: string | null;
  readonly onAction: (action: Exclude<Action, 'react'>) => void;
  readonly onReact: (emoji: string | null) => void;
}

export const MessageMenu = ({ actions, mine, onAction, onReact }: MessageMenuProps) => {
  const [open, setOpen] = useState(false);
  const choose = (run: () => void) => {
    setOpen(false);
    run();
  };
  return (
    <>
      <button
        type="button"
        aria-label="Message actions"
        className="rounded px-2 text-slate-500 hover:bg-slate-200 dark:hover:bg-slate-700"
        onClick={() => setOpen(true)}
      >
        ⋯
      </button>
      {open && (
        <Dialog title="Message" onClose={() => setOpen(false)}>
          {actions.includes('react') && (
            <div className="mb-3 flex flex-wrap gap-1">
              {REACTIONS.map((emoji) => (
                <Button
                  key={emoji}
                  variant={mine === emoji ? 'primary' : 'ghost'}
                  aria-label={`React ${emoji}`}
                  onClick={() => choose(() => onReact(mine === emoji ? null : emoji))}
                >
                  {emoji}
                </Button>
              ))}
            </div>
          )}
          <div className="flex flex-col gap-1">
            {actions.map((action) =>
              action === 'react' ? null : (
                <Button
                  key={action}
                  variant="ghost"
                  className="text-left"
                  onClick={() => choose(() => onAction(action))}
                >
                  {LABELS[action]}
                </Button>
              ),
            )}
          </div>
        </Dialog>
      )}
    </>
  );
};
