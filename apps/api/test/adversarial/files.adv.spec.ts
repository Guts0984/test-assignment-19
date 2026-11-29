import { describe, expect, it } from 'vitest';
import { createGroup, people, PNG, removeMember, send, upload, uploadId } from '../attacker/chats';
import { expectError } from '../attacker/errors';
import { useStack } from '../attacker/use-stack';
import { expectStatus, signIn, type Device } from '../attacker/users';

const MAX = 20 * 1024 * 1024;
const stack = useStack({ env: { ACCESS_TOKEN_TTL_SECONDS: '8000000' } });
const linkTo = async (device: Device, fileId: number) =>
  expectStatus<{ url: string }>(await device.api.post(`/api/files/${fileId}/link`, {}), 200).url;
const shared = async (bytes: Buffer, name: string) => {
  const [owner, member] = (await people(stack(), 2)) as [Device, Device];
  const chatId = await createGroup(owner, [member]);
  const fileId = await uploadId(owner, bytes, name);
  await send(owner, chatId, { attachmentIds: [fileId] });
  return { owner, member, chatId, fileId };
};

describe('uploads', () => {
  it('accepts exactly 20 MB and refuses one byte more', async () => {
    const [user] = (await people(stack(), 1)) as [Device];
    expect((await upload(user, Buffer.alloc(MAX, 1))).status).toBe(201);
    expectError(await upload(user, Buffer.alloc(MAX + 1, 1)), 413, 'PAYLOAD_TOO_LARGE');
    // Without a declared length the stream itself is measured.
    const chunked = await user.api.request('POST', '/api/files?name=x', {
      raw: Buffer.alloc(MAX + 1, 1),
      headers: { 'content-type': 'application/octet-stream', 'transfer-encoding': 'chunked' },
    });
    expectError(chunked, 413, 'PAYLOAD_TOO_LARGE');
    expectError(await upload(user, Buffer.alloc(0)), 400, 'VALIDATION_FAILED');
  });

  it('serves HTML and SVG as inert downloads, whatever they are called', async () => {
    for (const [bytes, name] of [
      ['<html><script>alert(1)</script>', 'page.png'],
      ['<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"/>', 'image.svg'],
    ] as const) {
      const { member, fileId } = await shared(Buffer.from(bytes), name);
      const reply = await member.api.get(await linkTo(member, fileId));
      expect(reply.status).toBe(200);
      expect(reply.headers['content-type']).toBe('application/octet-stream');
      expect(reply.headers['content-disposition']).toMatch(/^attachment;/);
      expect(reply.headers['x-content-type-options']).toBe('nosniff');
      expect(reply.headers['content-security-policy']).toContain('sandbox');
    }
  });

  it('neutralises traversal and header tricks in names', async () => {
    const { member, fileId, owner } = await shared(PNG, '../../etc/passwd\r\nX-Evil: 1');
    const reply = await member.api.get(await linkTo(member, fileId));
    expect(reply.headers['content-disposition']).toBe("inline; filename*=UTF-8''passwdX-Evil%201");
    expect(reply.headers['x-evil']).toBeUndefined();
    const row = await stack().db.storedFile.findUniqueOrThrow({ where: { id: fileId } });
    expect(row.storageKey).toMatch(new RegExp(`^u${owner.user.id}/[0-9a-f-]{36}$`));
  });
});

describe('INV-12: file links', () => {
  it('work only for the device they were issued to', async () => {
    const { owner, member, fileId } = await shared(PNG, 'a.png');
    const url = await linkTo(member, fileId);
    expect((await member.api.get(url)).bytes).toEqual(PNG);
    // Another member, a bare client, and the same user's other device.
    expectError(await owner.api.get(url), 403, 'FILE_LINK_INVALID');
    expectError(await stack().client().get(url), 403, 'FILE_LINK_INVALID');
    const second = await signIn(stack(), member.user);
    expectError(await second.api.get(url), 403, 'FILE_LINK_INVALID');
    const forged = new URL(url, 'http://x');
    for (const [key, value] of [
      ['u', String(owner.user.id)],
      ['s', String(owner.sessionId)],
      ['e', '9999999999999'],
      ['v', 'thumbnail'],
      ['sig', 'AAAA'],
    ] as const) {
      const changed = new URL(forged);
      changed.searchParams.set(key, value);
      expectError(await member.api.get(`${changed.pathname}${changed.search}`), 403);
    }
    const other = await uploadId(owner, PNG);
    expectError(await member.api.get(url.replace(`/files/${fileId}/`, `/files/${other}/`)), 403);
    for (const query of ['', '?v=original', `?${forged.searchParams.toString()}&x=1`]) {
      expect((await member.api.get(`/api/files/${fileId}/content${query}`)).status).toBe(400);
    }
  });

  it.each([
    [59_000, 200],
    [60_000, 403],
    [61_000, 403],
  ])('%d ms after issue answers %d', async (age, status) => {
    await stack().clock.freeze(new Date('2026-10-01T00:00:00Z'));
    const { member, fileId } = await shared(PNG, 'a.png');
    const url = await linkTo(member, fileId);
    await stack().clock.advance(age);
    expect((await member.api.get(url)).status).toBe(status);
    await stack().clock.reset();
  });

  it('die with removal, ban, ended device and deletion, also after restart and flush', async () => {
    const [moderator] = (await people(stack(), 1)) as [Device];
    await stack().db.user.update({ where: { id: moderator.user.id }, data: { isModerator: true } });
    const cases = [
      async (c: Awaited<ReturnType<typeof shared>>) => removeMember(c.owner, c.chatId, c.member),
      async (c: Awaited<ReturnType<typeof shared>>) =>
        moderator.api.put(`/api/moderation/users/${c.member.user.id}/ban`),
      async (c: Awaited<ReturnType<typeof shared>>) =>
        c.member.api.del(`/api/devices/${c.member.sessionId}`),
      async (c: Awaited<ReturnType<typeof shared>>) =>
        c.member.api.del(`/api/chats/${c.chatId}/messages/1?scope=me`),
      async (c: Awaited<ReturnType<typeof shared>>) =>
        c.owner.api.del(`/api/chats/${c.chatId}/messages/1?scope=everyone`),
    ];
    const issued = [];
    for (const revoke of cases) {
      const context = await shared(PNG, 'a.png');
      const url = await linkTo(context.member, context.fileId);
      expect((await context.member.api.get(url)).status).toBe(200);
      expect((await revoke(context)).status).toBe(204);
      issued.push({ context, url });
    }
    await stack().flushRedis();
    await stack().copies[0]?.kill();
    await stack().copies[0]?.start();
    for (const { context, url } of issued) {
      const reply = await context.member.api.get(url);
      expect([403, 404]).toContain(reply.status);
      expectError(reply, reply.status);
    }
  });
});
