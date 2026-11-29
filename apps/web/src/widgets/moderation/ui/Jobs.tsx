import {
  operationsRetry,
  useOperationsJobs,
} from '../../../shared/api/generated/operations/operations';
import { errorText } from '../../../shared/lib/form-errors';
import { fullTime } from '../../../shared/lib/format';
import { useAction } from '../../../shared/lib/use-action';
import { Button, FormError } from '../../../shared/ui/controls';

export const Jobs = () => {
  const jobs = useOperationsJobs({ query: { refetchInterval: 5000 } });
  const action = useAction(() => jobs.refetch());
  return (
    <section data-testid="jobs" className="flex flex-col gap-2">
      <h2 className="font-semibold">Failed background tasks</h2>
      <FormError message={jobs.isError ? errorText(jobs.error) : action.problem} />
      {jobs.data?.jobs.length === 0 && (
        <p className="text-sm text-slate-500">Nothing has failed.</p>
      )}
      {jobs.data?.jobs.map((job) => (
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
    </section>
  );
};
