import { limitRule } from '@messenger/shared/limits/sliding-window';
import type { Socket } from 'socket.io';
import { apiError } from '../../../common/api-error';
import { mapError } from '../../../common/error-mapping';
import { ipRule } from '../../../common/ip-rules';
import { requestIp } from '../../../common/request-ip';
import type { Env } from '../../../config/env.schema';
import type { Limiter } from '../../../infra/limiter';
import type { Authenticator } from '../../auth/authenticator';

/** The same token rules as HTTP, checked before a connection exists. */
export const createHandshake =
  (env: Env, limiter: Limiter, authenticate: Authenticator) =>
  (socket: Socket, next: (error?: Error) => void): void => {
    const check = async () => {
      if (env.IP_LIMITS_ENABLED) {
        const { max, windowSeconds, onFailure } = ipRule(env, 'socket');
        const ip = requestIp(env, socket.request);
        const rule = limitRule(max, windowSeconds);
        await limiter.take({ key: `ip:socket:${ip}`, rule, onFailure });
      }
      const token: unknown = socket.handshake.auth['token'];
      if (typeof token !== 'string') throw apiError('UNAUTHENTICATED');
      const auth = await authenticate(token);
      socket.data = { userId: Number(auth.userId), sessionId: Number(auth.sessionId) };
    };
    check().then(
      () => {
        next();
      },
      (error: unknown) => {
        const { body } = mapError(error);
        next(Object.assign(new Error(body.error.code), { data: body }));
      },
    );
  };
