import { JOB_PAYLOADS, type JobType } from '@messenger/shared/jobs/registry';
import type { Deps } from '../../infra/deps';
import { nextAttemptAt } from './domain/retry';
import type { Handler, Handlers, Outcome } from './handler';
import { claim, finish, postpone, renew, retryOrFail, type Claimed } from './repo';

export interface Runner {
  /** Runs an outbox job if it is due and nobody else holds it. */
  readonly run: (jobId: bigint, generation: number) => Promise<void>;
}

/** Error text for the moderator: the name and a short message, never a payload. */
const describeError = (error: unknown): string =>
  (error instanceof Error ? `${error.name}: ${error.message}` : 'unknown error').slice(0, 300);

const policyOf = ({ env }: Deps, type: JobType) =>
  type === 'pushSend'
    ? { maxAttempts: env.PUSH_MAX_ATTEMPTS, backoffMs: env.PUSH_BACKOFF_BASE_MS }
    : { maxAttempts: env.JOB_MAX_ATTEMPTS, backoffMs: env.JOB_BACKOFF_BASE_MS };

export const createRunner = (deps: Deps, handlers: Handlers, owner: string): Runner => {
  const execute = async (job: Claimed): Promise<void> => {
    const handler = handlers[job.type] as Handler<JobType> | undefined;
    if (!handler) throw new Error(`unknown job type ${job.type}`);
    const payload = JOB_PAYLOADS[job.type].parse(job.payload);
    const lease = deps.env.JOB_LEASE_MS;
    const progress = (checkpoint?: object) => renew(deps.db, job.id, owner, lease, checkpoint);
    // Long handlers keep their claim while they work.
    const beat = setInterval(() => void progress().catch(() => undefined), lease / 3);
    let outcome: Outcome;
    try {
      const lastAttempt = job.attempts >= policyOf(deps, job.type).maxAttempts;
      outcome = await handler.run(deps, payload, { jobId: job.id, lastAttempt, progress });
    } catch (error) {
      const retryAt = nextAttemptAt(policyOf(deps, job.type), job.attempts, await deps.clock.now());
      if (!retryAt) await handler.exhausted?.(deps, payload);
      await retryOrFail(deps.db, job.id, owner, retryAt, describeError(error));
      return;
    } finally {
      clearInterval(beat);
    }
    if (outcome.kind === 'later') await postpone(deps.db, job.id, owner, outcome.at);
    else await finish(deps.db, job.id, owner, await deps.clock.now());
  };
  return {
    run: async (jobId, generation) => {
      const job = await claim(deps.db, {
        id: jobId,
        generation,
        owner,
        leaseMs: deps.env.JOB_LEASE_MS,
        now: await deps.clock.now(),
      });
      if (job) await execute(job);
    },
  };
};
