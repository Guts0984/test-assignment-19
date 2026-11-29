import type { Publisher } from './publisher';
import type { SessionEvents } from './session-events';

/** What the realtime gateway offers the rest of the application once it is up. */
export interface Realtime {
  readonly publisher: Publisher;
  readonly sessions: SessionEvents;
}

/**
 * Stands in for the gateway until it has started; calls made before that have no
 * connected devices to reach.
 */
export interface RealtimeSlot extends Realtime {
  readonly attach: (realtime: Realtime) => void;
}

export const createRealtimeSlot = (): RealtimeSlot => {
  const slot: { current?: Realtime } = {};
  return {
    attach: (realtime) => {
      slot.current = realtime;
    },
    publisher: {
      toChat: (...args) => slot.current?.publisher.toChat(...args),
      hintChat: (...args) => slot.current?.publisher.hintChat(...args),
      hintUser: (...args) => slot.current?.publisher.hintUser(...args),
      joined: async (...args) => slot.current?.publisher.joined(...args),
      removed: async (...args) => slot.current?.publisher.removed(...args),
    },
    sessions: { revoked: async (ids) => slot.current?.sessions.revoked(ids) },
  };
};
