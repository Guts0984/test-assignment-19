import type { Me } from '@messenger/shared/schemas/api/auth';
import { useEffect, useState } from 'react';
import { OutboxContext } from '../../entities/outbox';
import { RealtimeContext } from '../../entities/presence';
import { ReplicaContext } from '../../entities/replica';
import type { Route } from '../../shared/lib/routes';
import { Spinner } from '../../shared/ui/surfaces';
import type { Device } from '../providers/device';
import { pushDeviceName } from '../providers/push';
import { startRuntime, type Runtime } from '../providers/runtime';
import { Screens } from './Screens';

export interface SignedInProps {
  readonly device: Device;
  readonly me: Me;
  readonly route: Route;
}

export const SignedIn = ({ device, me, route }: SignedInProps) => {
  const [runtime, setRuntime] = useState<Runtime | null>(null);
  const [pushDevice, setPushDevice] = useState<string | null>(null);
  useEffect(() => {
    let active = true;
    let started: Runtime | null = null;
    void device.claim(me.id).then(async () => {
      if (!active) return;
      await device.db.put('meta', me, 'me');
      started = startRuntime(device.db, me);
      setRuntime(started);
    });
    return () => {
      active = false;
      started?.stop();
      setRuntime(null);
    };
    // The account, not the object: a refreshed profile keeps the runtime.
  }, [device, me.id]);
  useEffect(() => {
    if (route.name !== 'settings') return;
    void device.db.get('meta', 'pushToken').then((token) => {
      setPushDevice(typeof token === 'string' ? pushDeviceName(token) : null);
    });
  }, [device, route.name]);
  if (!runtime) return <Spinner />;
  return (
    <ReplicaContext.Provider value={runtime.replica}>
      <OutboxContext.Provider value={runtime.outbox}>
        <RealtimeContext.Provider value={runtime.realtime}>
          <Screens
            route={route}
            me={me}
            pushDevice={pushDevice}
            onSignOut={() => {
              runtime.stop();
              void device.signOut();
            }}
          />
        </RealtimeContext.Provider>
      </OutboxContext.Provider>
    </ReplicaContext.Provider>
  );
};
