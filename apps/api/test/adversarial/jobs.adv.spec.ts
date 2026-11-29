import { randomBytes } from 'node:crypto';
import { createStorage } from '@messenger/storage/storage';
import type { JobList, LoadSummary } from '@messenger/shared/schemas/api/operations';
import { describe, expect, it } from 'vitest';
import { burst } from '../attacker/burst';
import { createGroup, people, PNG, remove, send, uploadId } from '../attacker/chats';
import { expectError } from '../attacker/errors';
import { mailbox } from '../attacker/mailbox';
import { poll } from '../attacker/poll';
import { settled } from '../attacker/pushes';
import { useStack } from '../attacker/use-stack';
import { expectStatus, PASSWORD, type Device } from '../attacker/users';
import { startWorker } from '../attacker/worker';

const stack = useStack({
  workers: 3,
  env: {
    JOB_MAX_ATTEMPTS: '3',
    JOB_BACKOFF_BASE_MS: '50',
    PRESENCE_GRACE_MS: '300',
    ACCESS_TOKEN_TTL_SECONDS: '8000000',
  },
});
const moderator = async () => {
  const [device] = (await people(stack(), 1)) as [Device];
  await stack().db.user.update({ where: { id: device.user.id }, data: { isModerator: true } });
  return device;
};
const storage = () =>
  createStorage({
    endpoint: stack().env['S3_ENDPOINT'] ?? '',
    region: stack().env['S3_REGION'] ?? '',
    bucket: stack().env['S3_BUCKET'] ?? '',
    accessKey: stack().env['S3_ACCESS_KEY'] ?? '',
    secretKey: stack().env['S3_SECRET_KEY'] ?? '',
  });
const exists = async (key: string) => {
  const body = await storage().get(key);
  body?.destroy();
  return body !== null;
};
const register = (name: string) =>
  stack()
    .client()
    .post('/api/auth/register', {
      email: `${name}@jobs.test`,
      username: name,
      password: PASSWORD,
    });

describe('INV-10b: several workers do each job once', () => {
  it('sends every email once, with a link that works, and keeps no token behind', async () => {
    const batch = randomBytes(5).toString('hex');
    const names = Array.from({ length: 30 }, (_, i) => `mail_${batch}_${i}`);
    await burst(names.length, (n) => register(names[n] as string));
    for (let n = 0; n < 5; n += 1) {
      await stack().db.outboxJob.updateMany({
        where: { status: 'pending' },
        data: { enqueuedAt: null },
      });
      await new Promise((done) => setTimeout(done, 100));
    }
    await settled(stack());
    for (const name of names) {
      expect(await mailbox(stack()).to(`${name}@jobs.test`), name).toHaveLength(1);
    }
    const [first] = await mailbox(stack()).to(`${names[0]}@jobs.test`);
    const text = await mailbox(stack()).text(first?.ID ?? '');
    const token = /token=([\w-]+)/.exec(text)?.[1] ?? '';
    expectStatus(await stack().client().post('/api/auth/confirm', { token }), 204);
    const kept = await stack().db.outboxJob.findMany({ where: { type: 'email' } });
    expect(JSON.stringify(kept.map((job) => job.payload))).not.toContain(token);
  });

  it('makes thumbnails once and erases files with their messages', async () => {
    const [owner, member] = (await people(stack(), 2)) as [Device, Device];
    const chatId = await createGroup(owner, [member]);
    const fileId = await uploadId(owner, PNG, 'p.png');
    const message = await send(owner, chatId, { attachmentIds: [fileId] });
    await settled(stack());
    const file = await stack().db.storedFile.findUniqueOrThrow({ where: { id: fileId } });
    expect([file.width, file.height, file.thumbnailKey !== null]).toEqual([1, 1, true]);
    const link = expectStatus<{ url: string }>(
      await member.api.post(`/api/files/${fileId}/link`, { variant: 'thumbnail' }),
      200,
    );
    const thumb = await member.api.get(link.url);
    expect(thumb.headers['content-type']).toBe('image/webp');
    expect(thumb.bytes.subarray(8, 12).toString()).toBe('WEBP');
    expectStatus(await remove(owner, chatId, message.seq), 204);
    await settled(stack());
    expect(await exists(file.storageKey)).toBe(false);
    expect(await exists(file.thumbnailKey ?? '')).toBe(false);
    expectError(await member.api.get(link.url), 404, 'FILE_NOT_FOUND');
  });

  it('erases uploads that were never used, after a day', async () => {
    const [owner] = (await people(stack(), 1)) as [Device];
    const unused = await uploadId(owner, Buffer.from('forgotten'), 'x.txt');
    const used = await uploadId(owner, Buffer.from('kept'), 'y.txt');
    await send(owner, await createGroup(owner, []), { attachmentIds: [used] });
    await settled(stack());
    const key = (await stack().db.storedFile.findUniqueOrThrow({ where: { id: unused } }))
      .storageKey;
    await stack().clock.advance(24 * 3_600_000 + 1000);
    // The sweep runs every few seconds.
    await poll(async () => !(await exists(key)), 'the sweep', 30_000);
    expect(await stack().db.storedFile.findUnique({ where: { id: used } })).not.toBeNull();
    await stack().clock.reset();
  });
});

describe('INV-10c: a job out of attempts', () => {
  it('is shown to the moderator and runs once when retried, however often asked', async () => {
    const admin = await moderator();
    const [user] = (await people(stack(), 1)) as [Device];
    // The mail server is unreachable for these workers.
    const broken = await Promise.all(
      stack().workers.map(async (worker) => {
        await worker.kill();
        return worker;
      }),
    );
    const bad = await startWorker({ ...stack().env, SMTP_PORT: '1' });
    // The mail box keeps earlier runs' mail: the address must be new.
    const name = `failing_${randomBytes(5).toString('hex')}`;
    await register(name);
    const failed = await poll(async () => {
      const list = expectStatus<JobList>(await admin.api.get('/api/moderation/jobs'), 200);
      return list.jobs.find((job) => job.type === 'email');
    }, 'the failure');
    expect(failed.attempts).toBe(3);
    expect(failed.lastError).toMatch(/ECONNREFUSED|connect/i);
    expect(JSON.stringify(failed)).not.toContain('token=');
    const retry = `/api/moderation/jobs/${failed.id}/retry`;
    expectError(await user.api.post(retry), 403, 'FORBIDDEN');
    expectError(await user.api.get('/api/moderation/jobs'), 403, 'FORBIDDEN');
    expectError(await user.api.get('/api/moderation/load'), 403, 'FORBIDDEN');
    // Failed jobs live in Postgres: Redis loss does not hide them.
    await stack().flushRedis();
    const list = expectStatus<JobList>(await admin.api.get('/api/moderation/jobs'), 200);
    expect(list.jobs.map((job) => job.id)).toContain(failed.id);
    await bad.kill();
    await Promise.all(broken.map((worker) => worker.start()));
    await burst(8, () => admin.api.post(retry));
    await settled(stack());
    expect(await mailbox(stack()).to(`${name}@jobs.test`)).toHaveLength(1);
    expectStatus(await admin.api.post(retry), 204);
    await settled(stack());
    expect(await mailbox(stack()).to(`${name}@jobs.test`)).toHaveLength(1);
    expectError(await admin.api.post('/api/moderation/jobs/999999/retry'), 404, 'NOT_FOUND');
  });

  it('is listed whole, page by page, however many there are', async () => {
    const admin = await moderator();
    const at = new Date();
    const filler = { type: 'linkPreview', payload: {}, status: 'failed', runAt: at, createdAt: at };
    await stack().db.outboxJob.createMany({ data: Array.from({ length: 205 }, () => filler) });
    const stored = await stack().db.outboxJob.findMany({
      where: { status: 'failed' },
      orderBy: { id: 'desc' },
    });
    const listed: number[] = [];
    let query = '';
    for (let page = 0; page < 10; page += 1) {
      const reply = await admin.api.get(`/api/moderation/jobs${query}`);
      const { jobs, nextBefore } = expectStatus<JobList>(reply, 200);
      listed.push(...jobs.map((job) => job.id));
      if (nextBefore === null) break;
      query = `?before=${nextBefore}`;
    }
    expect(listed).toEqual(stored.map((job) => Number(job.id)));
    expectError(await admin.api.get('/api/moderation/jobs?before=0'), 400, 'VALIDATION_FAILED');
    await stack().db.outboxJob.deleteMany({ where: { type: 'linkPreview', status: 'failed' } });
  });

  it('reports the load: messages, delivery latency and the push queue', async () => {
    const admin = await moderator();
    const [owner] = (await people(stack(), 1)) as [Device];
    const chatId = await createGroup(owner, []);
    for (let n = 0; n < 3; n += 1) await send(owner, chatId);
    await settled(stack());
    const load = expectStatus<LoadSummary>(await admin.api.get('/api/moderation/load'), 200);
    expect(load.messagesLastMinute).toBeGreaterThanOrEqual(3);
    expect(load.messagesPerMinute).toBeGreaterThan(0);
    expect(load.pushQueue).toEqual({ waiting: 0, due: 0, failed: 0 });
    expect(load.jobs).toEqual({ pending: 0, failed: 0 });
  });
});
