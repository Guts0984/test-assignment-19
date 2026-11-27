export const SENDER_STATES = ['sending', 'sent', 'delivered', 'read', 'failed'] as const;
export type SenderState = (typeof SENDER_STATES)[number];

export const SENDER_EVENTS = ['ack', 'deliver', 'read', 'reject', 'retry'] as const;
export type SenderEvent = (typeof SENDER_EVENTS)[number];

export interface SenderTransition {
  readonly from: SenderState;
  readonly event: SenderEvent;
  readonly to: SenderState;
  readonly trigger: string;
}

/** The README table is generated from this list. */
export const SENDER_TRANSITIONS: readonly SenderTransition[] = [
  {
    from: 'sending',
    event: 'ack',
    to: 'sent',
    trigger: 'Server stored the message and returned its seq',
  },
  {
    from: 'sending',
    event: 'reject',
    to: 'failed',
    trigger: 'Server refused permanently (blocked, not a member, invalid, slow mode)',
  },
  {
    from: 'failed',
    event: 'retry',
    to: 'sending',
    trigger: 'User taps retry; the same client id is resent',
  },
  {
    from: 'failed',
    event: 'ack',
    to: 'sent',
    trigger: 'Sync shows the server does have the message',
  },
  {
    from: 'sent',
    event: 'deliver',
    to: 'delivered',
    trigger: 'A device of another member acknowledged receipt',
  },
  {
    from: 'sent',
    event: 'read',
    to: 'read',
    trigger: 'Another member read up to the message (chats of at most 50)',
  },
  {
    from: 'delivered',
    event: 'read',
    to: 'read',
    trigger: 'Another member read up to the message (chats of at most 50)',
  },
];

/** Returns the next state; events that do not apply leave the state unchanged. */
export const nextSenderState = (state: SenderState, event: SenderEvent): SenderState =>
  SENDER_TRANSITIONS.find((t) => t.from === state && t.event === event)?.to ?? state;

/** Status of a stored message, derived from the delivery and read watermarks. */
export const storedSenderState = (
  seq: number,
  deliveredUpTo: number,
  readUpTo: number,
): SenderState => {
  if (seq <= readUpTo) return 'read';
  return seq <= deliveredUpTo ? 'delivered' : 'sent';
};
