import { describe, expect, it } from 'vitest';
import {
  canWrite,
  historyFromOnJoin,
  isInHistory,
  isMuted,
  showsReaders,
  slowModeWaitMs,
} from './chat';
import {
  canChangeRole,
  canLeave,
  canManageGroup,
  canRemoveMember,
  canTransferOwnership,
} from './group';
import { canDeleteForEveryone, canEdit } from './message';
import { ROLES, type Permission, type Role } from './roles';

const code = (permission: Permission) => (permission.ok ? 'ok' : permission.error);
const pairs = ROLES.flatMap((actor) => ROLES.map((target) => [actor, target] as const));

describe('group permissions', () => {
  it.each([
    ['owner', true],
    ['admin', true],
    ['member', false],
  ] as const)('%s manages the group: %s', (role, expected) => {
    expect(canManageGroup(role).ok).toBe(expected);
  });

  it('allows exactly these removals', () => {
    const allowed = pairs
      .filter(([actor, role]) => canRemoveMember(actor, { role, isSelf: false }).ok)
      .map((pair) => pair.join('>'));
    expect(allowed).toEqual(['owner>admin', 'owner>member', 'admin>member']);
  });

  it('never allows removing yourself through removal', () => {
    for (const role of ROLES) {
      expect(canRemoveMember(role, { role, isSelf: true }).ok).toBe(false);
    }
  });

  it('allows exactly these role changes of other members', () => {
    const allowed = pairs.flatMap(([actor, role]) =>
      (['admin', 'member'] as const)
        .filter((next) => next !== role && canChangeRole(actor, { role, isSelf: false }, next).ok)
        .map((next) => `${actor}: ${role}->${next}`),
    );
    expect(allowed).toEqual([
      'owner: admin->member',
      'owner: member->admin',
      'admin: member->admin',
    ]);
  });

  it('lets an admin step down but no one change the owner', () => {
    expect(canChangeRole('admin', { role: 'admin', isSelf: true }, 'member').ok).toBe(true);
    for (const actor of ROLES) {
      for (const isSelf of [true, false]) {
        expect(canChangeRole(actor, { role: 'owner', isSelf }, 'member').ok).toBe(false);
      }
    }
  });

  it('transfers ownership only from the owner to someone else', () => {
    const allowed = pairs.filter(
      ([actor, role]) => canTransferOwnership(actor, { role, isSelf: false }).ok,
    );
    expect(allowed.map(([actor]) => actor)).toEqual(['owner', 'owner', 'owner']);
    expect(canTransferOwnership('owner', { role: 'owner', isSelf: true }).ok).toBe(false);
  });

  it('keeps the owner in until ownership is transferred or the group is empty', () => {
    expect(code(canLeave('owner', 1))).toBe('OWNER_MUST_TRANSFER');
    expect(code(canLeave('owner', 0))).toBe('ok');
    expect(code(canLeave('admin', 5))).toBe('ok');
  });
});

describe('delete for everyone', () => {
  const windowMs = 48 * 3600 * 1000;
  const createdAt = new Date('2026-01-01T00:00:00Z');
  const at = (age: number) => new Date(createdAt.getTime() + age);
  const base = { createdAt, windowMs, now: at(0) };

  it.each([
    [windowMs - 1000, 'ok'],
    [windowMs - 1, 'ok'],
    [windowMs, 'DELETE_WINDOW_EXPIRED'],
    [windowMs + 1000, 'DELETE_WINDOW_EXPIRED'],
  ])('author at age %d ms: %s', (age, expected) => {
    const input = { ...base, now: at(age), isAuthor: true, actorRole: null, authorRole: null };
    expect(code(canDeleteForEveryone(input))).toBe(expected);
  });

  it('decides other people`s messages by role, at any age', () => {
    const now = at(10 * windowMs);
    const allowed = [null, ...ROLES].flatMap((actorRole) =>
      [null, ...ROLES]
        .filter(
          (authorRole) =>
            canDeleteForEveryone({ ...base, now, isAuthor: false, actorRole, authorRole }).ok,
        )
        .map((authorRole) => `${String(actorRole)}>${String(authorRole)}`),
    );
    expect(allowed).toEqual([
      'owner>null',
      'owner>owner',
      'owner>admin',
      'owner>member',
      'admin>null',
      'admin>admin',
      'admin>member',
    ]);
  });

  it('gives a direct-chat peer no right to delete', () => {
    const input = { ...base, isAuthor: false, actorRole: null, authorRole: null };
    expect(code(canDeleteForEveryone(input))).toBe('NOT_ALLOWED');
  });
});

describe('editing', () => {
  it.each([
    [{ isAuthor: false, state: 'active', isForwarded: false }, 'NOT_ALLOWED'],
    [{ isAuthor: true, state: 'deleted', isForwarded: false }, 'MESSAGE_DELETED'],
    [{ isAuthor: true, state: 'active', isForwarded: true }, 'FORWARD_NOT_EDITABLE'],
    [{ isAuthor: true, state: 'edited', isForwarded: false }, 'ok'],
  ] as const)('%o -> %s', (message, expected) => {
    expect(code(canEdit(message))).toBe(expected);
  });
});

describe('writing into a chat', () => {
  const flags = ['banned', 'isMember', 'blockedByPeer', 'blockingPeer'] as const;
  const combos = Array.from({ length: 2 ** flags.length }, (_, mask) =>
    Object.fromEntries(flags.map((flag, bit) => [flag, Boolean(mask & (1 << bit))])),
  ) as Record<(typeof flags)[number], boolean>[];

  it.each(['direct', 'group'] as const)('follows the precedence in a %s chat', (chatType) => {
    for (const combo of combos) {
      const expected = combo.banned
        ? 'ACCOUNT_BANNED'
        : !combo.isMember
          ? 'CHAT_NOT_FOUND'
          : chatType === 'direct' && combo.blockedByPeer
            ? 'CHAT_BLOCKED'
            : chatType === 'direct' && combo.blockingPeer
              ? 'BLOCKED_BY_YOU'
              : 'ok';
      expect(code(canWrite({ ...combo, chatType }))).toBe(expected);
    }
  });
});

describe('slow mode, receipts, history and mute', () => {
  const now = new Date('2026-01-01T00:01:00Z');
  const ago = (ms: number) => new Date(now.getTime() - ms);
  const wait = (role: Role, seconds: number, lastSentAt: Date | null) =>
    slowModeWaitMs({ role, slowModeSeconds: seconds, lastSentAt, now });

  it('counts down to the exact boundary', () => {
    expect(wait('member', 30, ago(29_000))).toBe(1000);
    expect(wait('member', 30, ago(30_000))).toBe(0);
    expect(wait('member', 30, ago(31_000))).toBe(0);
    expect(wait('member', 30, null)).toBe(0);
    expect(wait('member', 0, ago(0))).toBe(0);
  });

  it('exempts owners and admins', () => {
    expect(wait('owner', 30, ago(0))).toBe(0);
    expect(wait('admin', 30, ago(0))).toBe(0);
  });

  it('shows readers up to the threshold inclusive', () => {
    expect(showsReaders(50, 50)).toBe(true);
    expect(showsReaders(51, 50)).toBe(false);
  });

  it('hides earlier history only when the group says so', () => {
    expect(historyFromOnJoin(true, 40)).toBe(0);
    expect(historyFromOnJoin(false, 40)).toBe(40);
    expect(isInHistory(40, 40)).toBe(false);
    expect(isInHistory(41, 40)).toBe(true);
  });

  it('ends a timed mute exactly at its deadline', () => {
    const mute = { mutedForever: false, mutedUntil: now };
    expect(isMuted(mute, ago(1000))).toBe(true);
    expect(isMuted(mute, now)).toBe(false);
    expect(isMuted({ mutedForever: true, mutedUntil: null }, now)).toBe(true);
    expect(isMuted({ mutedForever: false, mutedUntil: null }, now)).toBe(false);
  });
});
