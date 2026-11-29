import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { ConfirmPage, LoginPage, RegisterPage, ResetPage } from '../pages/auth';
import { authStore } from '../shared/auth/session';
import { navigate, useLocation } from '../shared/lib/location';
import { useStore } from '../shared/lib/store';
import { matchRoute, returnPath } from '../shared/lib/routes';
import { Spinner } from '../shared/ui/surfaces';
import { openDevice, type Device } from './providers/device';
import { enableOfflineStart } from './providers/offline';
import { SignedIn } from './shell/SignedIn';

const RECONNECT_MS = 5000;
const AUTH_PAGES = {
  login: LoginPage,
  register: RegisterPage,
  confirm: ConfirmPage,
  reset: ResetPage,
};

/** The local store and the session, opened once per tab. */
const useDevice = () => {
  const [device, setDevice] = useState<Device | null>(null);
  useEffect(() => {
    void openDevice().then(async (opened) => {
      setDevice(opened);
      await opened.refresh();
    });
    void enableOfflineStart().catch(() => undefined);
  }, []);
  return device;
};

const Gate = () => {
  const device = useDevice();
  const auth = useStore(authStore);
  const { path, query } = useLocation();
  const route = matchRoute(path);
  const publicPage = route.name in AUTH_PAGES;
  const offline = auth.status === 'signedIn' && auth.token === null;

  // Started without a network: keep trying until the session is confirmed.
  useEffect(() => {
    if (!device || !offline) return;
    const retry = () => void device.refresh();
    const timer = setInterval(retry, RECONNECT_MS);
    window.addEventListener('online', retry);
    return () => {
      clearInterval(timer);
      window.removeEventListener('online', retry);
    };
  }, [device, offline]);

  useEffect(() => {
    if (!device) return;
    if (auth.status === 'signedOut') {
      // An ended or banned session leaves nothing behind on the device.
      void device.forget();
      if (!publicPage) {
        const next = path === '/' ? '' : `?next=${encodeURIComponent(path)}`;
        navigate(`/login${next}`, { replace: true });
      }
    }
    if (auth.status === 'signedIn' && route.name === 'login') {
      navigate(returnPath(query), { replace: true });
    }
  }, [device, auth.status, publicPage, path]);

  if (!device || auth.status === 'starting') return <Spinner />;
  if (publicPage) {
    const Page = AUTH_PAGES[route.name as keyof typeof AUTH_PAGES];
    return <Page />;
  }
  if (auth.status !== 'signedIn') return <Spinner />;
  return <SignedIn device={device} me={auth.me} route={route} />;
};

export const AppRoot = () => {
  const [client] = useState(
    () =>
      new QueryClient({
        defaultOptions: { queries: { staleTime: 5000, retry: 1, networkMode: 'always' } },
      }),
  );
  return (
    <QueryClientProvider client={client}>
      <Gate />
    </QueryClientProvider>
  );
};
