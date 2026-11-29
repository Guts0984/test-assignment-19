import { createContext, useContext } from 'react';
import { useStore } from '../../shared/lib/store';
import type { Replica, Snapshot } from './model/replica';

export const ReplicaContext = createContext<Replica | null>(null);

export const useReplica = (): Replica => {
  const replica = useContext(ReplicaContext);
  if (!replica) throw new Error('no replica provider');
  return replica;
};

export const useSnapshot = (): Snapshot => useStore(useReplica().store);
