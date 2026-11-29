/** One protection, how to switch it off, and the tests that must then fail. */
export interface Mutation {
  readonly protection: string;
  readonly file: string;
  readonly find: string;
  readonly replace: string;
  /** Workspace package whose tests guard it, and the test files to run. */
  readonly pkg: '@messenger/api' | '@messenger/db';
  readonly tests: readonly string[];
}

const MIGRATION = 'packages/db/prisma/migrations/0001_init/migration.sql';

export const MUTATIONS: readonly Mutation[] = [
  {
    protection: 'authentication guard',
    file: 'apps/api/src/common/auth.guard.ts',
    find: 'request.auth = await this.authenticate(bearer);',
    replace:
      'request.auth = await this.authenticate(bearer).catch(() => ({ userId: 1n, sessionId: 1n, isModerator: false }));',
    pkg: '@messenger/api',
    tests: ['auth-tokens'],
  },
  {
    protection: 'chat membership check (REST)',
    file: 'apps/api/src/modules/core/access.ts',
    find: "if (!member || member.removedAt) throw apiError('CHAT_NOT_FOUND');",
    replace: "if (!member) throw apiError('CHAT_NOT_FOUND');",
    pkg: '@messenger/api',
    tests: ['removal-race', 'idor'],
  },
  {
    protection: 'chat membership check (socket)',
    file: 'apps/api/src/modules/realtime/hub/rooms.ts',
    find: 'if (!member || member.removedAt) return false;',
    replace: 'if (member === undefined) return false;',
    pkg: '@messenger/api',
    tests: ['socket-authz'],
  },
  {
    protection: 'username validator',
    file: 'packages/shared/src/schemas/api/auth.ts',
    find: 'export const USERNAME_PATTERN = /^[a-z0-9_]{3,32}$/;',
    replace: 'export const USERNAME_PATTERN = /^[\\s\\S]*$/;',
    pkg: '@messenger/api',
    tests: ['input.adv'],
  },
  {
    protection: 'unique (chat, seq) constraint',
    file: MIGRATION,
    find: 'CREATE UNIQUE INDEX messages_chat_seq_key ON messages (chat_id, seq);',
    replace: 'CREATE INDEX messages_chat_seq_key ON messages (chat_id, seq);',
    pkg: '@messenger/db',
    tests: ['constraints'],
  },
  {
    protection: 'idempotency constraint',
    file: MIGRATION,
    find: 'CREATE UNIQUE INDEX messages_sender_client_id_key ON',
    replace: 'CREATE INDEX messages_sender_client_id_key ON',
    pkg: '@messenger/db',
    tests: ['constraints'],
  },
  {
    protection: 'edit version check',
    file: 'apps/api/src/modules/messages/flows/edit.ts',
    find: "where: { id: row.id, version: edit.version, state: { not: 'deleted' } },",
    replace: "where: { id: row.id, state: { not: 'deleted' } },",
    pkg: '@messenger/api',
    tests: ['edit-delete'],
  },
  {
    protection: 'invite limit guard',
    file: 'apps/api/src/modules/invites/flows/join.ts',
    find: 'AND uses < max_uses AND',
    replace: 'AND',
    pkg: '@messenger/api',
    tests: ['invite-limit'],
  },
  {
    protection: 'push dedup key',
    file: 'apps/worker/src/jobs/push/domain/compose.ts',
    find: '`${sessionId}:${chatId}:${windowStart.getTime()}`',
    replace: '`${sessionId}:${chatId}:${windowStart.getTime()}:${Math.random()}`',
    pkg: '@messenger/api',
    tests: ['push-once'],
  },
  {
    protection: 'message rate limiter',
    file: 'apps/api/src/modules/messages/flows/send.ts',
    find: 'limitRule(deps.env.LIMIT_MESSAGES_MAX,',
    replace: 'limitRule(1_000_000,',
    pkg: '@messenger/api',
    tests: ['message-limit'],
  },
  {
    protection: 'per-IP limiter',
    file: 'apps/api/src/common/ip-limit.guard.ts',
    find: 'if (!name || !this.env.IP_LIMITS_ENABLED) return true;',
    replace: 'if (name === undefined || this.env.IP_LIMITS_ENABLED) return true;',
    pkg: '@messenger/api',
    tests: ['ip-limit'],
  },
];
