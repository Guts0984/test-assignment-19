import type { Message } from '@messenger/shared/schemas/entities';
import { chatSummaries } from '../../../entities/chat';
import { useOutbox } from '../../../entities/outbox';
import { useSnapshot } from '../../../entities/replica';
import { navigate } from '../../../shared/lib/location';
import { chatPath } from '../../../shared/lib/routes';
import { uuid } from '../../../shared/lib/uuid';
import { Button } from '../../../shared/ui/controls';
import { Dialog } from '../../../shared/ui/surfaces';

export const ForwardDialog = ({
  message,
  onClose,
}: {
  readonly message: Message;
  readonly onClose: () => void;
}) => {
  const { state } = useSnapshot();
  const { outbox, flush } = useOutbox();
  const forward = async (chatId: number) => {
    await outbox.put({
      clientMsgId: uuid(),
      chatId,
      forwardFrom: { chatId: message.chatId, seq: message.seq },
      files: [],
      attachmentIds: [],
      createdAt: Date.now(),
      status: 'sending',
    });
    flush();
    onClose();
    navigate(chatPath(chatId));
  };
  return (
    <Dialog title="Forward to" onClose={onClose}>
      <ul className="max-h-80 overflow-y-auto">
        {chatSummaries(state, Date.now()).map((chat) => (
          <li key={chat.chatId}>
            <Button
              variant="ghost"
              className="w-full text-left"
              onClick={() => void forward(chat.chatId)}
            >
              {chat.title}
            </Button>
          </li>
        ))}
      </ul>
    </Dialog>
  );
};
