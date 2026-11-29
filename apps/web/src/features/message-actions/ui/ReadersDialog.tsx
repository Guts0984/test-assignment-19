import { useReadsReaders } from '../../../shared/api/generated/reads/reads';
import { errorText } from '../../../shared/lib/form-errors';
import { FormError } from '../../../shared/ui/controls';
import { Dialog, Spinner } from '../../../shared/ui/surfaces';

export const ReadersDialog = ({
  chatId,
  seq,
  onClose,
}: {
  readonly chatId: number;
  readonly seq: number;
  readonly onClose: () => void;
}) => {
  const readers = useReadsReaders(chatId, seq, { query: { staleTime: 0 } });
  return (
    <Dialog title="Read by" onClose={onClose}>
      {readers.isPending && <Spinner />}
      {readers.isError && <FormError message={errorText(readers.error)} />}
      {readers.data && readers.data.readers.length === 0 && <p>Nobody yet.</p>}
      <ul data-testid="readers">
        {readers.data?.readers.map((reader) => (
          <li key={reader.userId}>{reader.username}</li>
        ))}
      </ul>
    </Dialog>
  );
};
