import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  nextSenderState,
  SENDER_EVENTS,
  SENDER_STATES,
  storedSenderState,
  type SenderState,
} from './sender';
import { nextServerState, SERVER_EVENTS, SERVER_STATES } from './server';

describe('sender state machine', () => {
  it('matches the full from x event matrix', () => {
    const matrix = Object.fromEntries(
      SENDER_STATES.map((state) => [
        state,
        SENDER_EVENTS.map((event) => nextSenderState(state, event)),
      ]),
    );
    expect(matrix).toEqual({
      //           ack        deliver      read         reject     retry
      sending: ['sent', 'sending', 'sending', 'failed', 'sending'],
      sent: ['sent', 'delivered', 'read', 'sent', 'sent'],
      delivered: ['delivered', 'delivered', 'read', 'delivered', 'delivered'],
      read: ['read', 'read', 'read', 'read', 'read'],
      failed: ['sent', 'failed', 'failed', 'failed', 'sending'],
    });
  });

  it('never moves a stored message backwards, whatever happens', () => {
    const rank: Record<SenderState, number> = {
      failed: 0,
      sending: 0,
      sent: 1,
      delivered: 2,
      read: 3,
    };
    fc.assert(
      fc.property(fc.array(fc.constantFrom(...SENDER_EVENTS)), (events) => {
        events.reduce<SenderState>((state, event) => {
          const next = nextSenderState(state, event);
          expect(rank[next]).toBeGreaterThanOrEqual(rank[state]);
          return next;
        }, 'sending');
      }),
    );
  });

  it('derives the stored status from the watermarks', () => {
    expect(storedSenderState(5, 4, 3)).toBe('sent');
    expect(storedSenderState(5, 5, 4)).toBe('delivered');
    expect(storedSenderState(5, 4, 5)).toBe('read');
  });
});

describe('server state machine', () => {
  it('matches the full from x event matrix with deleted terminal', () => {
    const matrix = SERVER_STATES.map((state) =>
      SERVER_EVENTS.map((event) => {
        const next = nextServerState(state, event);
        return next.ok ? next.value : next.error;
      }),
    );
    expect(matrix).toEqual([
      ['edited', 'deleted'],
      ['edited', 'deleted'],
      ['MESSAGE_DELETED', 'MESSAGE_DELETED'],
    ]);
  });
});
