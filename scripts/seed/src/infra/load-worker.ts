import { parentPort, workerData } from 'node:worker_threads';
import { buildChats } from '../domain/chats';
import { PROFILES } from '../domain/profile';
import { partition } from '../rows/messages';
import { loadMessages } from './load-messages';
import { workerDataSchema } from './worker-data';

/** One thread loads one partition; it rebuilds the same chat plan from the seed. */
const input = workerDataSchema.parse(workerData);
const chats = buildChats(PROFILES[input.profile], input.seed);
const own = partition(chats, input.parts)[input.part] ?? [];

void loadMessages(input, own).then(
  () => parentPort?.postMessage('done'),
  (error: unknown) => {
    throw error;
  },
);
