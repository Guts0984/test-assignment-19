import type { Metadata, Viewport } from 'next';
import type { ReactNode } from 'react';
import '../src/app/styles.css';

export const metadata: Metadata = { title: 'Messenger', icons: { icon: '/icon.svg' } };
export const viewport: Viewport = { width: 'device-width', initialScale: 1 };

export default function RootLayout({ children }: { readonly children: ReactNode }) {
  return (
    <html lang="en">
      <body className="bg-slate-50 text-slate-900 dark:bg-slate-900 dark:text-slate-100">
        {children}
      </body>
    </html>
  );
}
