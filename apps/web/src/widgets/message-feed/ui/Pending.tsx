import { useOutbox, useOutboxEntries } from '../../../entities/outbox';
import { StatusMark } from '../../../entities/message';
import { retried } from '../../../features/send-message';
import { Button } from '../../../shared/ui/controls';

/** Messages still on this device, after everything the server has numbered. */
export const Pending = ({ chatId }: { readonly chatId: number }) => {
  const { outbox, flush } = useOutbox();
  const entries = useOutboxEntries().filter((entry) => entry.chatId === chatId);
  return (
    <>
      {entries.map((entry) => (
        <div key={entry.clientMsgId} data-testid="pending" className="flex justify-end px-3 py-0.5">
          <div className="max-w-[85%] rounded-2xl bg-sky-100 px-3 py-1.5 opacity-80 dark:bg-sky-900">
            <span className="break-words whitespace-pre-wrap">
              {entry.text ?? (entry.forwardFrom ? 'Forwarded message' : 'Attachment')}
            </span>
            <div className="flex flex-wrap items-center justify-end gap-2 text-xs">
              {entry.error && (
                <span role="alert" className="text-rose-600">
                  {entry.error}
                </span>
              )}
              {entry.status === 'failed' && (
                <>
                  <Button
                    variant="ghost"
                    onClick={() => void outbox.put(retried(entry)).then(flush)}
                  >
                    Retry
                  </Button>
                  <Button variant="ghost" onClick={() => void outbox.remove(entry.clientMsgId)}>
                    Discard
                  </Button>
                </>
              )}
              <StatusMark status={entry.status} />
            </div>
          </div>
        </div>
      ))}
    </>
  );
};
