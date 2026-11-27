import type { IncomingMessage } from 'node:http';
import type { Env } from '../config/env.schema';
import { clientIp } from './client-ip';

export const requestIp = (env: Env, request: IncomingMessage): string => {
  const header = request.headers['x-forwarded-for'];
  const forwarded = Array.isArray(header) ? header.join(',') : header;
  return clientIp(request.socket.remoteAddress ?? 'unknown', forwarded, env.TRUSTED_PROXY_IPS);
};
