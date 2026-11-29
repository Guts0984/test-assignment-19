import { chatTitle } from '../../entities/chat';
import { useOutbox } from '../../entities/outbox';
import { useSnapshot } from '../../entities/replica';
import { chatPath } from '../../shared/lib/routes';
import { Link } from '../../shared/ui/Link';
import { Screen, Spinner } from '../../shared/ui/surfaces';
import { GroupPanel, PeerPanel } from '../../widgets/chat-info';

export const ChatInfoPage = ({ chatId }: { readonly chatId: number }) => {
  const { state } = useSnapshot();
  const { flush } = useOutbox();
  const slot = state.chats[chatId];
  const back = (
    <Link href={chatPath(chatId)} aria-label="Back" className="p-2">
      ←
    </Link>
  );
  if (!slot?.chat || !slot.self || slot.self.rev <= slot.removedRev) {
    return (
      <Screen title="Chat" back={back}>
        <Spinner label="This chat is not available" />
      </Screen>
    );
  }
  return (
    <Screen title={chatTitle(slot)} back={back}>
      {slot.chat.peer ? (
        <PeerPanel userId={slot.chat.peer.userId} username={slot.chat.peer.username} />
      ) : (
        <GroupPanel chat={slot.chat} self={slot.self} me={state.userId} onChanged={flush} />
      )}
    </Screen>
  );
};
