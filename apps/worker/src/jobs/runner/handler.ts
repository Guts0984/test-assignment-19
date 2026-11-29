import type { JobPayload, JobType } from '@messenger/shared/jobs/registry';
import type { Deps } from '../../infra/deps';

export type Outcome =
  | { readonly kind: 'done' }
  /** Not due yet: run again at `at` without counting an attempt. */
  | { readonly kind: 'later'; readonly at: Date };

export const done: Outcome = { kind: 'done' };
export const later = (at: Date): Outcome => ({ kind: 'later', at });

export interface JobContext {
  readonly jobId: bigint;
  /** A failure of this run is final. */
  readonly lastAttempt: boolean;
  /** Extends the claim, optionally saving a checkpoint. Throws if the claim was lost. */
  readonly progress: (payload?: object) => Promise<void>;
}

export interface Handler<T extends JobType> {
  /** Must have the same effect however often it runs for one payload. */
  readonly run: (deps: Deps, payload: JobPayload<T>, context: JobContext) => Promise<Outcome>;
  /** Called when the last attempt has failed. */
  readonly exhausted?: (deps: Deps, payload: JobPayload<T>) => Promise<void>;
}

export type Handlers = { readonly [T in JobType]: Handler<T> };
