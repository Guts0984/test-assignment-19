import { createContext, useContext, useEffect } from 'react';
import { useStore } from '../../shared/lib/store';
import { presenceStore, typingStore } from './model/presence';

export interface Realtime {
  /** Adds the people one part of the screen shows; the result removes them again. */
  readonly watch: (userIds: readonly number[]) => () => void;
  readonly typing: (chatId: number) => void;
}

export const RealtimeContext = createContext<Realtime>({
  watch: () => () => undefined,
  typing: () => undefined,
});

export const useRealtime = (): Realtime => useContext(RealtimeContext);

export const useWatchedPresence = (userIds: readonly number[]) => {
  const { watch } = useRealtime();
  const key = userIds.join(',');
  useEffect(() => (key ? watch(key.split(',').map(Number)) : undefined), [key, watch]);
  return useStore(presenceStore);
};

export const useTypists = (chatId: number) => useStore(typingStore)[chatId] ?? [];
