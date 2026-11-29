import { useSnapshot } from '../../entities/replica';
import { blocksUnblock, useBlocksList } from '../../shared/api/generated/blocks/blocks';
import { devicesEnd, useDevicesList } from '../../shared/api/generated/devices/devices';
import { usersUpdateMe, useUsersMe } from '../../shared/api/generated/users/users';
import { fullTime } from '../../shared/lib/format';
import { useAction } from '../../shared/lib/use-action';
import { Button, FormError } from '../../shared/ui/controls';
import { Link } from '../../shared/ui/Link';
import { Screen, Spinner } from '../../shared/ui/surfaces';

export interface SettingsPageProps {
  /** Signs this device out and clears its data. */
  readonly onSignOut: () => void;
  /** The push device name of this browser, as the push service's page lists it. */
  readonly pushDevice: string | null;
}

const Devices = () => {
  const devices = useDevicesList();
  const action = useAction(() => devices.refetch());
  return (
    <section data-testid="devices" className="flex flex-col gap-2">
      <h2 className="font-semibold">Devices</h2>
      {devices.isPending && <Spinner />}
      <FormError message={action.problem} />
      {devices.data?.devices.map((device) => (
        <div
          key={device.id}
          data-testid="device"
          data-current={device.current}
          className="flex flex-wrap items-center gap-2 border-b border-slate-100 py-1 text-sm dark:border-slate-800"
        >
          <span className="min-w-0 flex-1 break-words">
            {device.userAgent}
            {device.current && <strong> (this device)</strong>}
            <br />
            <span className="text-slate-500">
              {device.ip} · active {fullTime(device.lastActiveAt)}
              {device.hasPushToken ? ' · pushes on' : ''}
            </span>
          </span>
          {!device.current && (
            <Button
              variant="danger"
              disabled={action.busy}
              onClick={() => void action.run(() => devicesEnd(device.id))}
            >
              End
            </Button>
          )}
        </div>
      ))}
    </section>
  );
};

export const SettingsPage = ({ onSignOut, pushDevice }: SettingsPageProps) => {
  const { state } = useSnapshot();
  const me = useUsersMe();
  const blocks = useBlocksList({ query: { queryKey: ['blocks', state.blocks] } });
  const action = useAction(() => Promise.all([me.refetch(), blocks.refetch()]));
  const hidden = state.settings?.hideLastSeen ?? me.data?.hideLastSeen ?? false;
  return (
    <Screen
      title="Settings"
      back={
        <Link href="/" aria-label="Back" className="p-2">
          ←
        </Link>
      }
    >
      <div className="mx-auto flex max-w-lg flex-col gap-6">
        <p>
          Signed in as <strong>{me.data?.username}</strong>
        </p>
        <label className="flex items-center gap-2">
          <input
            type="checkbox"
            checked={hidden}
            onChange={(e) =>
              void action.run(() => usersUpdateMe({ hideLastSeen: e.target.checked }))
            }
          />
          Hide when I was last seen
        </label>
        <FormError message={action.problem} />
        <Devices />
        <section className="flex flex-col gap-2">
          <h2 className="font-semibold">Blocked users</h2>
          {blocks.data?.blocked.length === 0 && <p className="text-sm text-slate-500">Nobody.</p>}
          {blocks.data?.blocked.map((user) => (
            <div key={user.id} className="flex items-center gap-2">
              <span className="min-w-0 flex-1 truncate">{user.username}</span>
              <Button variant="ghost" onClick={() => void action.run(() => blocksUnblock(user.id))}>
                Unblock
              </Button>
            </div>
          ))}
        </section>
        {pushDevice && (
          <p className="text-sm text-slate-500">
            Push notifications for this browser appear on the push service page under device{' '}
            <code data-testid="push-device">{pushDevice}</code>.
          </p>
        )}
        <Button variant="danger" onClick={onSignOut}>
          Sign out
        </Button>
      </div>
    </Screen>
  );
};
