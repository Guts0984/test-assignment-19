const normalise = (address: string): string => address.replace(/^::ffff:/, '');

/**
 * The client address. `X-Forwarded-For` counts only when the connection comes from a
 * trusted proxy, and then only the entry that proxy appended, so a client cannot
 * choose its own address.
 */
export const clientIp = (
  peer: string,
  forwardedFor: string | undefined,
  trustedProxies: readonly string[],
): string => {
  const direct = normalise(peer);
  if (!trustedProxies.includes(direct) || !forwardedFor) return direct;
  const appended = forwardedFor.split(',').at(-1)?.trim();
  return appended ? normalise(appended) : direct;
};
