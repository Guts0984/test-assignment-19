import type { Me } from '@messenger/shared/schemas/api/auth';
import { ChatPage } from '../../pages/chat';
import { ChatInfoPage } from '../../pages/chat-info';
import { HomePage } from '../../pages/home';
import { InvitePage } from '../../pages/invite';
import { ModeratorPage } from '../../pages/moderator';
import { NewChatPage } from '../../pages/new-chat';
import { SearchPage } from '../../pages/search';
import { SettingsPage } from '../../pages/settings';
import { cx } from '../../shared/lib/classes';
import type { Route } from '../../shared/lib/routes';
import { ChatList } from '../../widgets/chat-list';

export interface ScreensProps {
  readonly route: Route;
  readonly me: Me;
  readonly pushDevice: string | null;
  readonly onSignOut: () => void;
}

const Screen = ({ route, me, pushDevice, onSignOut }: ScreensProps) => {
  switch (route.name) {
    case 'home':
      return <HomePage />;
    case 'chat':
      return <ChatPage key={route.chatId} chatId={route.chatId} />;
    case 'chatInfo':
      return <ChatInfoPage key={route.chatId} chatId={route.chatId} />;
    case 'search':
      return <SearchPage />;
    case 'new':
      return <NewChatPage />;
    case 'settings':
      return <SettingsPage pushDevice={pushDevice} onSignOut={onSignOut} />;
    case 'moderator':
      return <ModeratorPage allowed={me.isModerator} />;
    case 'invite':
      return <InvitePage token={route.token} />;
    default:
      return (
        <p role="alert" className="p-4">
          This page does not exist.
        </p>
      );
  }
};

/** Two panes on wide screens; on a phone the list and the screen take turns. */
export const Screens = (props: ScreensProps) => {
  const { route, me } = props;
  const home = route.name === 'home';
  const active = route.name === 'chat' || route.name === 'chatInfo' ? route.chatId : null;
  return (
    <div className="flex h-dvh w-full overflow-hidden">
      <aside
        className={cx(
          'w-full min-w-0 border-r border-slate-200 md:block md:w-80 md:shrink-0 dark:border-slate-700',
          home ? 'block' : 'hidden',
        )}
      >
        <ChatList activeChatId={active} moderator={me.isModerator} />
      </aside>
      <main className={cx('min-w-0 flex-1 md:block', home ? 'hidden' : 'block')}>
        <Screen {...props} />
      </main>
    </div>
  );
};
