import { Link } from '../../shared/ui/Link';
import { Screen } from '../../shared/ui/surfaces';
import { Bans, Jobs, Load, Reports } from '../../widgets/moderation';

export const ModeratorPage = ({ allowed }: { readonly allowed: boolean }) => (
  <Screen
    title="Moderation"
    back={
      <Link href="/" aria-label="Back" className="p-2">
        ←
      </Link>
    }
  >
    {allowed ? (
      <div className="mx-auto flex max-w-3xl flex-col gap-6">
        <Load />
        <Reports />
        <Bans />
        <Jobs />
      </div>
    ) : (
      <p role="alert">Only service moderators can open this page.</p>
    )}
  </Screen>
);
