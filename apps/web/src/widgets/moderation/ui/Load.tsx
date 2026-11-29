import { useOperationsLoad } from '../../../shared/api/generated/operations/operations';
import { errorText } from '../../../shared/lib/form-errors';
import { FormError } from '../../../shared/ui/controls';

const Tile = ({ label, value }: { readonly label: string; readonly value: string }) => (
  <div className="rounded-lg border border-slate-200 p-2 dark:border-slate-700">
    <dt className="text-xs text-slate-500">{label}</dt>
    <dd className="text-xl font-semibold">{value}</dd>
  </div>
);

const ms = (value: number | null) => (value === null ? 'n/a' : `${value} ms`);

export const Load = () => {
  const load = useOperationsLoad({ query: { refetchInterval: 5000 } });
  const data = load.data;
  return (
    <section data-testid="load" className="flex flex-col gap-2">
      <h2 className="font-semibold">Load, last {data?.windowMinutes ?? '…'} minutes</h2>
      <FormError message={load.isError ? errorText(load.error) : null} />
      {data && (
        <dl className="grid grid-cols-2 gap-2 sm:grid-cols-3">
          <Tile label="Messages per minute (average)" value={String(data.messagesPerMinute)} />
          <Tile label="Messages in the last minute" value={String(data.messagesLastMinute)} />
          <Tile label="Delivery latency p50" value={ms(data.delivery.p50Ms)} />
          <Tile label="Delivery latency p95" value={ms(data.delivery.p95Ms)} />
          <Tile
            label="Pushes waiting / due"
            value={`${data.pushQueue.waiting} / ${data.pushQueue.due}`}
          />
          <Tile label="Failed pushes" value={String(data.pushQueue.failed)} />
          <Tile
            label="Jobs pending / failed"
            value={`${data.jobs.pending} / ${data.jobs.failed}`}
          />
        </dl>
      )}
    </section>
  );
};
