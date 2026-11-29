import { moderationBan } from '../../../shared/api/generated/moderation/moderation';
import { reportsResolve, useReportsList } from '../../../shared/api/generated/reports/reports';
import { errorText } from '../../../shared/lib/form-errors';
import { fullTime } from '../../../shared/lib/format';
import { useAction } from '../../../shared/lib/use-action';
import { Button, FormError } from '../../../shared/ui/controls';

export const Reports = () => {
  const reports = useReportsList({ status: 'open' }, { query: { refetchInterval: 10_000 } });
  const action = useAction(() => reports.refetch());
  return (
    <section data-testid="reports" className="flex flex-col gap-2">
      <h2 className="font-semibold">Reports</h2>
      <FormError message={reports.isError ? errorText(reports.error) : action.problem} />
      {reports.data?.reports.length === 0 && (
        <p className="text-sm text-slate-500">No open reports.</p>
      )}
      {reports.data?.reports.map((report) => (
        <article
          key={report.id}
          data-testid="report"
          className="rounded-lg border border-slate-200 p-2 text-sm dark:border-slate-700"
        >
          <p>
            <strong>{report.reporter.username}</strong> reported{' '}
            <strong>{report.target.username}</strong> · {fullTime(report.createdAt)}
          </p>
          <p className="break-words">Reason: {report.reason}</p>
          {report.message && (
            <blockquote className="my-1 border-l-2 border-slate-400 pl-2 break-words whitespace-pre-wrap">
              {report.message.state === 'deleted'
                ? 'The message was deleted.'
                : report.message.text}
              {report.message.attachments.length > 0 && (
                <span className="block text-slate-500">
                  Files: {report.message.attachments.join(', ')}
                </span>
              )}
            </blockquote>
          )}
          <div className="flex flex-wrap gap-1">
            <Button
              variant="danger"
              disabled={report.target.banned}
              onClick={() => void action.run(() => moderationBan(report.target.id))}
            >
              {report.target.banned ? 'Banned' : `Ban ${report.target.username}`}
            </Button>
            <Button
              variant="ghost"
              onClick={() => void action.run(() => reportsResolve(report.id))}
            >
              Resolve
            </Button>
          </div>
        </article>
      ))}
    </section>
  );
};
