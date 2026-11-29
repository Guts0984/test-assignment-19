import { useInfiniteQuery } from '@tanstack/react-query';
import {
  operationsJobs,
  operationsRetry,
} from '../../../shared/api/generated/operations/operations';
import { errorText } from '../../../shared/lib/form-errors';
import { fullTime } from '../../../shared/lib/format';
import { useAction } from '../../../shared/lib/use-action';
import { Button, FormError } from '../../../shared/ui/controls';

export const Jobs = () => {
  const jobs = useInfiniteQuery({
    queryKey: ['failed-jobs'],
    queryFn: ({ pageParam }) => operationsJobs(pageParam ? { before: pageParam } : {}),
    initialPageParam: 0,
    getNextPageParam: (page) => page.nextBefore ?? undefined,
    refetchInterval: 5000,
  });
  const failed = jobs.data?.pages.flatMap((page) => page.jobs);
  const action = useAction(() => jobs.refetch());
  return (
    <section data-testid="jobs" className="flex flex-col gap-2">
      <h2 className="font-semibold">Failed background tasks</h2>
      <FormError message={jobs.isError ? errorText(jobs.error) : action.problem} />
      {failed?.length === 0 && <p className="text-sm text-slate-500">Nothing has failed.</p>}
      {failed?.map((job) => (
        <div
          key={job.id}
          data-testid="failed-job"
          className="flex flex-wrap items-center gap-2 border-b border-slate-100 py-1 text-sm dark:border-slate-800"
        >
          <span className="min-w-0 flex-1 break-words">
            #{job.id} {job.type} · {job.attempts} attempts · {fullTime(job.createdAt)}
            <br />
            <span className="text-rose-600">{job.lastError}</span>
          </span>
          <Button
            disabled={action.busy}
            onClick={() => void action.run(() => operationsRetry(job.id))}
          >
            Run again
          </Button>
        </div>
      ))}
      {jobs.hasNextPage && (
        <Button variant="ghost" onClick={() => void jobs.fetchNextPage()}>
          Older failures
        </Button>
      )}
    </section>
  );
};
