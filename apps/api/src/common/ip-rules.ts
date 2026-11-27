import type { Env } from '../config/env.schema';
import type { FailurePolicy } from '../infra/limiter';

export type IpLimitName = 'login' | 'register' | 'reset' | 'upload' | 'search' | 'socket';

/** Credential endpoints fail closed without Redis; the rest stay available. */
export const ipRule = (
  env: Env,
  name: IpLimitName,
): { max: number; windowSeconds: number; onFailure: FailurePolicy } => {
  const rules = {
    login: [env.IP_LIMIT_LOGIN_MAX, env.IP_LIMIT_LOGIN_WINDOW_S, 'closed'],
    register: [env.IP_LIMIT_REGISTER_MAX, env.IP_LIMIT_REGISTER_WINDOW_S, 'closed'],
    reset: [env.IP_LIMIT_RESET_MAX, env.IP_LIMIT_RESET_WINDOW_S, 'closed'],
    upload: [env.IP_LIMIT_UPLOAD_MAX, env.IP_LIMIT_UPLOAD_WINDOW_S, 'open'],
    search: [env.IP_LIMIT_SEARCH_MAX, env.IP_LIMIT_SEARCH_WINDOW_S, 'open'],
    socket: [env.IP_LIMIT_SOCKET_MAX, env.IP_LIMIT_SOCKET_WINDOW_S, 'open'],
  } as const;
  const [max, windowSeconds, onFailure] = rules[name];
  return { max, windowSeconds, onFailure };
};
