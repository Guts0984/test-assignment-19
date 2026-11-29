import { resolve } from 'node:path';
import type { NextConfig } from 'next';
import { env } from './src/config/env';
import { publicEnv } from './src/config/env.public';

// Scripts and styles are Next's own; user content is always rendered as text.
const policy = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' blob: data:",
  ["connect-src 'self' ws: wss:", publicEnv.NEXT_PUBLIC_API_BASE_URL].join(' ').trim(),
  "worker-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "frame-ancestors 'none'",
  "form-action 'self'",
].join('; ');

const config: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  outputFileTracingRoot: resolve(import.meta.dirname, '../..'),
  eslint: { ignoreDuringBuilds: true },
  headers: () =>
    Promise.resolve([
      {
        source: '/:path*',
        headers: [
          ...(env.NODE_ENV === 'development'
            ? []
            : [{ key: 'Content-Security-Policy', value: policy }]),
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'Referrer-Policy', value: 'no-referrer' },
        ],
      },
      { source: '/sw.js', headers: [{ key: 'Cache-Control', value: 'no-cache' }] },
    ]),
  // Without a proxy in front (local development) the web server forwards API calls.
  rewrites: () =>
    Promise.resolve([{ source: '/api/:path*', destination: `${env.API_INTERNAL_URL}/api/:path*` }]),
};

export default config;
