import { ClientApp } from '../../src/app/client-app';

// One shell serves every path: screens change in the browser, also while offline.
export default function Page() {
  return <ClientApp />;
}
