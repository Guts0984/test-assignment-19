import type { Reply } from '../../../../apps/api/test/attacker/client';
import { expectStatus } from '../../../../apps/api/test/attacker/users';

/** Statuses a client simply repeats: a copy is restarting or Redis is away. */
const TRANSIENT = new Set([0, 502, 503, 504]);

/**
 * Repeats a request until the server answers, as a client does through a fault. Only
 * requests that are safe to repeat may be passed.
 */
export const insist = async (call: () => Promise<Reply>, timeoutMs = 60_000): Promise<Reply> => {
  const deadline = performance.now() + timeoutMs;
  for (;;) {
    const reply = await call().catch((error: unknown) => {
      if (performance.now() >= deadline) throw error;
      return null;
    });
    if (reply && !TRANSIENT.has(reply.status)) return reply;
    if (reply && performance.now() >= deadline) expectStatus(reply, 200);
    await new Promise((done) => setTimeout(done, 200));
  }
};
