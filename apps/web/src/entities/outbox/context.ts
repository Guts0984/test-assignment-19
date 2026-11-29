import { createContext, useContext } from 'react';
import { useStore } from '../../shared/lib/store';
import type { Outbox, OutboxEntry } from './model/outbox';

export interface OutboxPort {
  readonly outbox: Outbox;
  /** Tries to send what is waiting. */
  readonly flush: () => void;
}

export const OutboxContext = createContext<OutboxPort | null>(null);

export const useOutbox = (): OutboxPort => {
  const port = useContext(OutboxContext);
  if (!port) throw new Error('no outbox provider');
  return port;
};

export const useOutboxEntries = (): readonly OutboxEntry[] => useStore(useOutbox().outbox.store);
