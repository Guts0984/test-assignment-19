'use client';

import dynamic from 'next/dynamic';

/** The app lives entirely in the browser: its data is on the device. */
export const ClientApp = dynamic(() => import('./root').then((module) => module.AppRoot), {
  ssr: false,
  loading: () => <p className="p-4 text-center text-slate-500">Loading…</p>,
});
