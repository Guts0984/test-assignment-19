import { describe, expect, it } from 'vitest';
import { createGroup, people, removeMember, send, upload, PNG } from '../attacker/chats';
import { codeOf, expectError } from '../attacker/errors';
import { assertInvariants } from '../attacker/invariants';
import { useStack } from '../attacker/use-stack';
import { expectStatus, type Device } from '../attacker/users';

const stack = useStack();
const setRole = (by: Device, chatId: number, target: Device, role: string) =>
  by.api.put(`/api/chats/${chatId}/members/${target.user.id}/role`, { role });
const four = async () => (await people(stack(), 4)) as [Device, Device, Device, Device];

/** Every group action, as a request by one person. */
const actions = (by: Device, chatId: number, target: Device) => ({
  rename: () => by.api.patch(`/api/chats/${chatId}`, { title: 'hijacked' }),
  history: () => by.api.patch(`/api/chats/${chatId}`, { historyVisible: true }),
  slowMode: () => by.api.patch(`/api/chats/${chatId}`, { slowModeSeconds: 60 }),
  photo: () => by.api.patch(`/api/chats/${chatId}`, { photoFileId: null }),
  add: () => by.api.post(`/api/chats/${chatId}/members`, { userIds: [target.user.id] }),
  remove: () => removeMember(by, chatId, target),
  promote: () => setRole(by, chatId, target, 'admin'),
  transfer: () => by.api.post(`/api/chats/${chatId}/owner`, { userId: target.user.id }),
  pin: () => by.api.put(`/api/chats/${chatId}/pins/1`),
  unpin: () => by.api.del(`/api/chats/${chatId}/pins/1`),
  invite: () =>
    by.api.post(`/api/chats/${chatId}/invites`, {
      maxUses: 5,
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
    }),
  invites: () => by.api.get(`/api/chats/${chatId}/invites`),
});

describe('group roles', () => {
  it('lets an ordinary member do none of it, and an admin of another group neither', async () => {
    const [owner, member, victim, otherAdmin] = await four();
    const chatId = await createGroup(owner, [member, victim]);
    await send(owner, chatId);
    await createGroup(otherAdmin, [owner, member, victim]);
    for (const [name, attempt] of Object.entries(actions(member, chatId, victim))) {
      expectError(await attempt(), 403, 'NOT_ALLOWED');
      expect(name).toBeTruthy();
    }
    for (const attempt of Object.values(actions(otherAdmin, chatId, victim))) {
      expectError(await attempt(), 404, 'CHAT_NOT_FOUND');
    }
    const chat = await stack().db.chat.findUniqueOrThrow({ where: { id: chatId } });
    expect([chat.title, chat.historyVisible, chat.slowModeSeconds, chat.memberCount]).toEqual([
      'group',
      false,
      0,
      3,
    ]);
  });

  it('lets admins manage members but never touch the owner or other admins', async () => {
    const [owner, admin, second, member] = await four();
    const chatId = await createGroup(owner, [admin, second, member]);
    expectStatus(await setRole(owner, chatId, admin, 'admin'), 204);
    expectStatus(await setRole(admin, chatId, second, 'admin'), 204);
    for (const reply of [
      await removeMember(admin, chatId, owner),
      await setRole(admin, chatId, owner, 'member'),
      await removeMember(admin, chatId, second),
      await setRole(admin, chatId, second, 'member'),
      await admin.api.post(`/api/chats/${chatId}/owner`, { userId: admin.user.id }),
    ]) {
      expectError(reply, 403, 'NOT_ALLOWED');
    }
    expectError(await owner.api.post(`/api/chats/${chatId}/leave`), 409, 'OWNER_MUST_TRANSFER');
    expectStatus(await removeMember(admin, chatId, member), 204);
    // An admin may step down.
    expectStatus(await setRole(second, chatId, second, 'member'), 204);
    expectStatus(
      await owner.api.post(`/api/chats/${chatId}/owner`, { userId: admin.user.id }),
      204,
    );
    expectStatus(await owner.api.post(`/api/chats/${chatId}/leave`), 204);
    await assertInvariants(stack(), { replay: false });
  });

  it('keeps exactly one owner under concurrent admin actions', async () => {
    const [owner, a, b, c] = await four();
    for (let round = 0; round < 20; round += 1) {
      const chatId = await createGroup(owner, [a, b, c]);
      for (const admin of [a, b]) await setRole(owner, chatId, admin, 'admin');
      const replies = await Promise.all([
        setRole(a, chatId, b, 'member'),
        setRole(b, chatId, a, 'member'),
        removeMember(a, chatId, owner),
        owner.api.post(`/api/chats/${chatId}/owner`, { userId: a.user.id }),
        owner.api.post(`/api/chats/${chatId}/owner`, { userId: b.user.id }),
        c.api.post(`/api/chats/${chatId}/leave`),
        owner.api.post(`/api/chats/${chatId}/leave`),
      ]);
      expect(replies.map((r) => r.status).filter((s) => s >= 500)).toEqual([]);
      const owners = await stack().db.membership.findMany({
        where: { chatId, role: 'owner', removedAt: null },
      });
      expect(owners).toHaveLength(1);
      for (const reply of replies.filter((r) => r.status >= 400)) {
        expect([
          'NOT_ALLOWED',
          'OWNER_MUST_TRANSFER',
          'MEMBER_NOT_FOUND',
          'CHAT_NOT_FOUND',
        ]).toContain(codeOf(reply));
      }
    }
    await assertInvariants(stack(), { replay: false });
  });

  it('accepts only the actor`s own image as a group photo', async () => {
    const [owner, member] = await four();
    const chatId = await createGroup(owner, [member]);
    const photo = async (by: Device, bytes: Buffer) =>
      expectStatus<{ fileId: number }>(await upload(by, bytes, 'p.png', 'chatPhoto'), 201).fileId;
    const foreign = await photo(member, PNG);
    const patch = (photoFileId: number) => owner.api.patch(`/api/chats/${chatId}`, { photoFileId });
    expectError(await patch(foreign), 400, 'VALIDATION_FAILED');
    expectError(await upload(owner, Buffer.from('<svg/>'), 'x.svg', 'chatPhoto'), 415);
    const first = await photo(owner, PNG);
    expectStatus(await patch(first), 200);
    expectStatus(await member.api.post(`/api/files/${first}/link`, {}), 200);
    expectStatus(await patch(await photo(owner, PNG)), 200);
    // The replaced photo is gone.
    expectError(await member.api.post(`/api/files/${first}/link`, {}), 404);
  });
});
