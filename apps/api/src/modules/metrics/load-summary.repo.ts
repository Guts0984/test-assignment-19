import type { LoadSummary } from '@messenger/shared/schemas/api/operations';
import type { Deps } from '../core/deps';

export const loadSummary = async ({ db, clock, env }: Deps): Promise<LoadSummary> => {
  const now = await clock.now();
  const minutes = env.METRICS_WINDOW_MINUTES;
  const since = new Date(now.getTime() - minutes * 60_000);
  const lastMinute = new Date(now.getTime() - 60_000);
  const [messages] = await db.$queryRaw<{ total: bigint; recent: bigint }[]>`
    SELECT count(*) AS total, count(*) FILTER (WHERE created_at > ${lastMinute}) AS recent
    FROM messages WHERE created_at > ${since} AND created_at <= ${now}`;
  const [delivery] = await db.$queryRaw<
    { samples: bigint; p50: number | null; p95: number | null }[]
  >`SELECT count(*) AS samples,
      percentile_disc(0.5) WITHIN GROUP (ORDER BY latency_ms) AS p50,
      percentile_disc(0.95) WITHIN GROUP (ORDER BY latency_ms) AS p95
    FROM delivery_samples WHERE sampled_at > ${since}`;
  const [jobs] = await db.$queryRaw<
    { pending: bigint; failed: bigint; waiting: bigint; due: bigint; push_failed: bigint }[]
  >`SELECT count(*) FILTER (WHERE status = 'pending' AND run_at <= ${now}) AS pending,
      count(*) FILTER (WHERE status = 'failed') AS failed,
      count(*) FILTER (WHERE status = 'pending' AND type = 'pushSend') AS waiting,
      count(*) FILTER (WHERE status = 'pending' AND type = 'pushSend' AND run_at <= ${now}) AS due,
      count(*) FILTER (WHERE status = 'failed' AND type = 'pushSend') AS push_failed
    FROM outbox WHERE status IN ('pending', 'failed')`;
  const total = Number(messages?.total ?? 0n);
  return {
    windowMinutes: minutes,
    messagesLastMinute: Number(messages?.recent ?? 0n),
    messagesPerMinute: Math.round((total / minutes) * 10) / 10,
    delivery: {
      samples: Number(delivery?.samples ?? 0n),
      p50Ms: delivery?.p50 ?? null,
      p95Ms: delivery?.p95 ?? null,
    },
    pushQueue: {
      waiting: Number(jobs?.waiting ?? 0n),
      due: Number(jobs?.due ?? 0n),
      failed: Number(jobs?.push_failed ?? 0n),
    },
    jobs: { pending: Number(jobs?.pending ?? 0n), failed: Number(jobs?.failed ?? 0n) },
  };
};
