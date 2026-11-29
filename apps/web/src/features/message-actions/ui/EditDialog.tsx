import type { Message } from '@messenger/shared/schemas/entities';
import { sentSchema } from '@messenger/shared/schemas/api/messages';
import { useState } from 'react';
import { messagesEdit } from '../../../shared/api/generated/messages/messages';
import { errorText } from '../../../shared/lib/form-errors';
import { Button, FormError, inputClass } from '../../../shared/ui/controls';
import { Dialog } from '../../../shared/ui/surfaces';
import { useReplica } from '../../../entities/replica';

export const EditDialog = ({
  message,
  onClose,
}: {
  readonly message: Message;
  readonly onClose: () => void;
}) => {
  const replica = useReplica();
  // The version the author started from: a newer one on the server wins.
  const [version] = useState(message.version);
  const [text, setText] = useState(message.text ?? '');
  const [problem, setProblem] = useState<string | null>(null);
  const save = async (event: { preventDefault: () => void }) => {
    event.preventDefault();
    if (!text.trim()) {
      setProblem('Write a message first');
      return;
    }
    try {
      const reply = sentSchema.parse(
        await messagesEdit(message.chatId, message.seq, { text, version }),
      );
      await replica.apply([{ type: 'message', message: reply.message }]);
      onClose();
    } catch (error) {
      setProblem(errorText(error));
    }
  };
  return (
    <Dialog title="Edit message" onClose={onClose}>
      <form onSubmit={(e) => void save(e)} className="flex flex-col gap-2">
        <textarea
          aria-label="Message text"
          className={inputClass}
          rows={4}
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
        <FormError message={problem} />
        <Button type="submit">Save</Button>
      </form>
    </Dialog>
  );
};
