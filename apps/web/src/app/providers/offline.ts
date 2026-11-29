/** Registers the service worker and hands it the files this page already uses. */
export const enableOfflineStart = async (): Promise<void> => {
  if (!('serviceWorker' in navigator)) return;
  await navigator.serviceWorker.register('/sw.js');
  const registration = await navigator.serviceWorker.ready;
  const used = performance
    .getEntriesByType('resource')
    .map((entry) => entry.name)
    .filter((name) => name.includes('/_next/static/'));
  registration.active?.postMessage({ type: 'precache', urls: ['/', '/icon.svg', ...used] });
};
