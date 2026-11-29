import ipaddr from 'ipaddr.js';

/** True only for globally routable unicast addresses. */
export const isPublicAddress = (address: string): boolean => {
  if (!ipaddr.isValid(address)) return false;
  const parsed = ipaddr.parse(address);
  if (parsed.kind() === 'ipv6') {
    const v6 = parsed as ipaddr.IPv6;
    if (v6.isIPv4MappedAddress()) return isPublicAddress(v6.toIPv4Address().toString());
  }
  return parsed.range() === 'unicast';
};

export interface Target {
  readonly url: URL;
  /** Set when the host is written as an address rather than a name. */
  readonly literal: string | null;
}

/**
 * The URLs a preview may fetch at all: http or https on the standard ports, without
 * credentials. `allowed` lists `host:port` pairs that tests may use.
 */
export const previewTarget = (raw: string, allowed: readonly string[]): Target | null => {
  if (!URL.canParse(raw)) return null;
  const url = new URL(raw);
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
  if (url.username || url.password) return null;
  if (url.port !== '' && !allowed.includes(url.host)) return null;
  const host = url.hostname.replace(/^\[|\]$/g, '');
  const literal = ipaddr.isValid(host) ? host : null;
  if (literal && !allowed.includes(url.host) && !isPublicAddress(literal)) return null;
  return { url, literal };
};
