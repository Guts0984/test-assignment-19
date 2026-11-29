import { randomUUID } from 'node:crypto';
import { chatViewSchema } from '@messenger/shared/schemas/api/chats';
import { hash } from '@node-rs/argon2';
import type { Pool } from 'pg';
import type { ChatPlan } from '../domain/topology';
import { createApi, type Api } from './api';
import { inBatches } from './batches';
import { createDevice, type VirtualDevice } from './device';
import type { Recorder } from './recorder';

export interface World {
  readonly devices: readonly VirtualDevice[];
  readonly chatIds: readonly number[];
}

interface Options {
  readonly db: Pool;
  readonly base: string;
  readonly users: number;
  readonly devicesPerUser: number;
  readonly password: string;
  readonly plan: readonly ChatPlan[];
  readonly recorder: Recorder;
  readonly log: (line: string) => void;
}

/** Accounts are written directly: registration by email is not what is being loaded. */
const createUsers = async (options: Options, run: string): Promise<readonly number[]> => {
  const passwordHash = await hash(options.password);
  const rows = await options.db.query<{ id: string }>(
    `INSERT INTO users (email, username, password_hash, email_confirmed_at, created_at)
     SELECT 'load_' || $1 || '_' || i || '@load.test', 'load_' || $1 || '_' || i, $2, now(), now()
     FROM generate_series(0, $3 - 1) i ORDER BY i RETURNING id`,
    [run, passwordHash, options.users],
  );
  return rows.rows.map((row) => Number(row.id));
};

const createChat = async (api: Api, chat: ChatPlan, ids: readonly number[]) => {
  const others = chat.members.slice(1).map((index) => ids[index]);
  const reply =
    chat.type === 'direct'
      ? await api.call('POST', '/api/chats/direct', { userId: others[0] })
      : await api.call('POST', '/api/chats/groups', {
          requestId: randomUUID(),
          title: 'load group',
          historyVisible: false,
          memberIds: others,
        });
  if (reply.status !== 200) throw new Error(`creating a chat answered ${reply.status}`);
  return chatViewSchema.parse(reply.body).chat.id;
};

/** Users, signed-in devices that hold a snapshot, and then the chats between them. */
export const buildWorld = async (options: Options): Promise<World> => {
  const run = randomUUID().slice(0, 6);
  const ids = await createUsers(options, run);
  const seats = ids.flatMap((userId, index) =>
    Array.from({ length: options.devicesPerUser }, () => ({ userId, index })),
  );
  const signedIn = await inBatches(seats, 8, async ({ userId, index }) => {
    const api = createApi(options.base);
    await api.login(`load_${run}_${index}@load.test`, options.password);
    const device = createDevice({ ...options, userId, api });
    await device.install();
    return { api, device };
  });
  options.log(`signed in ${signedIn.length} devices`);
  const chatIds = await inBatches(options.plan, 8, (chat) => {
    const creator = signedIn[(chat.members[0] ?? 0) * options.devicesPerUser];
    if (!creator) throw new Error('a chat without a creator');
    return createChat(creator.api, chat, ids);
  });
  options.log(`created ${chatIds.length} chats`);
  return { devices: signedIn.map((entry) => entry.device), chatIds };
};
