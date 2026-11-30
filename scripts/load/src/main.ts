import { setTimeout as sleep } from 'node:timers/promises';
import { Redis } from 'ioredis';
import { Pool } from 'pg';
import { env } from './config/env';
import { createRandom } from './domain/random';
import { summary } from './domain/stats';
import { planChats } from './domain/topology';
import { inBatches } from './infra/batches';
import { createRecorder } from './infra/recorder';
import { buildWorld } from './infra/setup';
import { serverProblems } from './infra/truth';
import { drive } from './run';
import { compareAll, settle } from './settle';

const log = (line: string) => void process.stdout.write(`${line}\n`);
const now = () => performance.now();

const flushRedis = async () => {
  const redis = new Redis(env.REDIS_URL);
  await redis.flushall();
  redis.disconnect();
  log('flushed Redis');
};

const main = async (): Promise<number> => {
  const db = new Pool({ connectionString: env.DATABASE_URL, max: 10 });
  const recorder = createRecorder(now);
  const world = await buildWorld({
    db,
    base: env.LOAD_BASE_URL,
    users: env.LOAD_USERS,
    devicesPerUser: env.LOAD_DEVICES,
    password: env.SEED_DEMO_PASSWORD,
    plan: planChats(env.LOAD_USERS, env.LOAD_GROUP_SIZE),
    recorder,
    log,
  });
  await inBatches(world.devices, 100, async (device) => {
    device.connect();
    await sleep(100);
  });
  log(`running for ${env.LOAD_DURATION_S} s at ${env.LOAD_MSG_RATE} messages/s`);
  const drops = await drive({
    devices: world.devices,
    random: createRandom(env.LOAD_SEED),
    durationMs: env.LOAD_DURATION_S * 1000,
    messagesPerSecond: env.LOAD_MSG_RATE,
    dropRate: env.LOAD_DROP_RATE,
    sleep: (ms) => sleep(ms),
    now,
    flush: env.LOAD_FLUSH_AT_S > 0 ? flushRedis : null,
    flushAtMs: env.LOAD_FLUSH_AT_S * 1000,
  });
  log('settling');
  const unsent = await settle(world.devices, (ms) => sleep(ms), now);
  const signedOut = world.devices.filter((device) => device.signedOut()).length;
  const differences = [
    ...(signedOut > 0 ? [`${signedOut} devices were signed out`] : []),
    ...(unsent > 0 ? [`${unsent} messages were never sent`] : []),
    ...(await serverProblems(db, world.chatIds, recorder.acceptedIds())),
    ...(await compareAll(db, world.devices)),
  ];
  const report = {
    users: env.LOAD_USERS,
    devices: world.devices.length,
    chats: world.chatIds.length,
    durationSeconds: env.LOAD_DURATION_S,
    ...drops,
    accepted: recorder.acceptedIds().length,
    sendMs: summary(recorder.sendMs()),
    deliveryMs: summary(recorder.deliveryMs()),
    counts: recorder.counts(),
    signedOut,
    differences: differences.length,
  };
  log(JSON.stringify(report, null, 2));
  for (const difference of differences.slice(0, 50)) log(difference);
  for (const device of world.devices) device.disconnect();
  await db.end();
  log(differences.length === 0 ? 'PASS: every device equals the server' : 'FAIL');
  return differences.length === 0 ? 0 : 1;
};

main().then(
  (code) => process.exit(code),
  (error: unknown) => {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exit(1);
  },
);
