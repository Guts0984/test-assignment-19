import { useState } from 'react';
import { chatTitle, slotMuted } from '../../../entities/chat';
import { typingText, useTypists, useWatchedPresence } from '../../../entities/presence';
import { useSnapshot } from '../../../entities/replica';
import { chatsMute, chatsUnmute } from '../../../shared/api/generated/chats/chats';
import { errorText } from '../../../shared/lib/form-errors';
import { fullTime, memberCountText } from '../../../shared/lib/format';
import { chatPath, searchPath } from '../../../shared/lib/routes';
import { navigate } from '../../../shared/lib/location';
import { Button, FormError } from '../../../shared/ui/controls';
import { Link } from '../../../shared/ui/Link';
import { Dialog } from '../../../shared/ui/surfaces';

const MuteDialog = ({
  chatId,
  muted,
  onClose,
}: {
  chatId: number;
  muted: boolean;
  onClose: () => void;
}) => {
  const [problem, setProblem] = useState<string | null>(null);
  const run = async (task: () => Promise<unknown>) => {
    try {
      await task();
      onClose();
    } catch (error) {
      setProblem(errorText(error));
    }
  };
  return (
    <Dialog title="Notifications" onClose={onClose}>
      <p className="mb-2 text-sm text-slate-500">Mentions still notify you in a muted chat.</p>
      <div className="flex flex-col gap-1">
        {muted && <Button onClick={() => void run(() => chatsUnmute(chatId))}>Unmute</Button>}
        <Button
          variant="ghost"
          onClick={() => void run(() => chatsMute(chatId, { duration: 'short' }))}
        >
          Mute for 8 hours
        </Button>
        <Button
          variant="ghost"
          onClick={() => void run(() => chatsMute(chatId, { duration: 'forever' }))}
        >
          Mute forever
        </Button>
        <FormError message={problem} />
      </div>
    </Dialog>
  );
};

export const ChatHeader = ({ chatId }: { readonly chatId: number }) => {
  const { state } = useSnapshot();
  const slot = state.chats[chatId];
  const [mute, setMute] = useState(false);
  const peer = slot?.chat?.peer;
  const presence = useWatchedPresence(peer ? [peer.userId] : []);
  const typists = useTypists(chatId);
  const now = Date.now();
  const status = peer ? presence[peer.userId] : undefined;
  const subtitle =
    typingText(typists, now) ||
    (peer
      ? status?.online
        ? 'online'
        : status?.lastSeenAt
          ? `last seen ${fullTime(status.lastSeenAt)}`
          : ''
      : slot?.chat
        ? memberCountText(slot.chat.memberCount)
        : '');
  const muted = slot ? slotMuted(slot, now) : false;
  return (
    <header className="flex min-h-14 items-center gap-2 border-b border-slate-200 px-2 dark:border-slate-700">
      <Link href="/" className="rounded p-2 md:hidden" aria-label="Back to chats">
        ←
      </Link>
      <Link href={`${chatPath(chatId)}/info`} className="min-w-0 flex-1" aria-label="Chat details">
        <h1 className="truncate font-semibold">{chatTitle(slot)}</h1>
        <p data-testid="chat-status" className="truncate text-xs text-slate-500">
          {subtitle}
        </p>
      </Link>
      <Button
        variant="ghost"
        aria-label="Search this chat"
        onClick={() => navigate(searchPath('', chatId))}
      >
        🔍
      </Button>
      <Button variant="ghost" aria-label="Notifications" onClick={() => setMute(true)}>
        {muted ? '🔕' : '🔔'}
      </Button>
      {mute && <MuteDialog chatId={chatId} muted={muted} onClose={() => setMute(false)} />}
    </header>
  );
};
