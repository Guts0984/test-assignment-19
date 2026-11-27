import type { ErrorCode } from '../errors/codes';
import type { ServerMessageState } from '../permissions/message';
import { err, ok, type Result } from '../result/result';

export const SERVER_STATES = ['active', 'edited', 'deleted'] as const;
export const SERVER_EVENTS = ['edit', 'delete'] as const;
export type ServerEvent = (typeof SERVER_EVENTS)[number];

export interface ServerTransition {
  readonly from: ServerMessageState;
  readonly event: ServerEvent;
  readonly to: ServerMessageState;
  readonly trigger: string;
}

export const SERVER_TRANSITIONS: readonly ServerTransition[] = [
  {
    from: 'active',
    event: 'edit',
    to: 'edited',
    trigger: 'Author edits, quoting the current version',
  },
  {
    from: 'edited',
    event: 'edit',
    to: 'edited',
    trigger: 'Author edits again, quoting the current version',
  },
  {
    from: 'active',
    event: 'delete',
    to: 'deleted',
    trigger: 'Author within 48 hours, or a group owner or admin, deletes for everyone',
  },
  {
    from: 'edited',
    event: 'delete',
    to: 'deleted',
    trigger: 'Author within 48 hours, or a group owner or admin, deletes for everyone',
  },
];

/** `deleted` is terminal: nothing leaves it. */
export const nextServerState = (
  state: ServerMessageState,
  event: ServerEvent,
): Result<ServerMessageState, ErrorCode> => {
  const found = SERVER_TRANSITIONS.find((t) => t.from === state && t.event === event);
  return found ? ok(found.to) : err('MESSAGE_DELETED');
};
