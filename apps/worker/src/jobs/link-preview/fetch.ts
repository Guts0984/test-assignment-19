import { lookup } from 'node:dns';
import { request as httpRequest, type IncomingMessage } from 'node:http';
import { request as httpsRequest } from 'node:https';
import type { LookupFunction } from 'node:net';
import { isPublicAddress, previewTarget, type Target } from './domain/address';

export interface FetchLimits {
  readonly timeoutMs: number;
  readonly maxBytes: number;
  readonly maxRedirects: number;
  readonly allowed: readonly string[];
}

/** `refused` is final: retrying cannot help. Network failures throw and are retried. */
export type Page =
  | { readonly kind: 'html'; readonly html: string; readonly url: string }
  | { readonly kind: 'refused'; readonly reason: string };

const refused = (reason: string): Page => ({ kind: 'refused', reason });
class Forbidden extends Error {}

/**
 * Resolves the name and connects only to an address that was checked: the answer used
 * for the connection is the one validated, so DNS rebinding changes nothing.
 */
const guardedLookup =
  (permitted: boolean): LookupFunction =>
  (hostname, options, callback) => {
    lookup(hostname, { all: true }, (error, addresses) => {
      // On failure Node passes no list at all.
      const first = error ? undefined : addresses[0];
      if (error || !first) {
        callback(error ?? new Error('no address'), '', 4);
      } else if (!permitted && !addresses.every((a) => isPublicAddress(a.address))) {
        callback(new Forbidden('private address'), '', 4);
      } else if (options.all) {
        callback(null, [first]);
      } else {
        callback(null, first.address, first.family);
      }
    });
  };

const get = (target: Target, limits: FetchLimits, signal: AbortSignal): Promise<IncomingMessage> =>
  new Promise((done, fail) => {
    const send = target.url.protocol === 'https:' ? httpsRequest : httpRequest;
    // No cookies, no credentials, no connection reuse.
    const request = send(target.url, {
      agent: false,
      signal,
      lookup: guardedLookup(limits.allowed.includes(target.url.host)),
      headers: { accept: 'text/html', 'user-agent': 'messenger-link-preview' },
    });
    request.once('response', done);
    request.once('error', fail);
    request.end();
  });

/** At most `max` bytes: the head of a page is all a preview needs. */
const readCapped = async (response: IncomingMessage, max: number): Promise<string> => {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of response as AsyncIterable<Buffer>) {
    chunks.push(chunk.subarray(0, max - size));
    size += chunk.length;
    if (size >= max) break;
  }
  return Buffer.concat(chunks).toString('utf8');
};

export const fetchPage = async (url: string, limits: FetchLimits): Promise<Page> => {
  // One deadline for the whole chain, redirects and body included.
  const signal = AbortSignal.timeout(limits.timeoutMs);
  let next = url;
  for (let hop = 0; hop <= limits.maxRedirects; hop += 1) {
    const target = previewTarget(next, limits.allowed);
    if (!target) return refused('address not allowed');
    let response: IncomingMessage;
    try {
      response = await get(target, limits, signal);
    } catch (error) {
      if (error instanceof Forbidden) return refused('address not allowed');
      throw error;
    }
    const status = response.statusCode ?? 0;
    const { location } = response.headers;
    if (status >= 300 && status < 400 && location) {
      response.destroy();
      if (!URL.canParse(location, target.url.href)) return refused('bad redirect');
      next = new URL(location, target.url).toString();
      continue;
    }
    if (status >= 500 || status === 429) {
      response.destroy();
      throw new Error(`preview target answered ${status}`);
    }
    if (status !== 200 || !/^text\/html\b/i.test(response.headers['content-type'] ?? '')) {
      response.destroy();
      return refused('not a web page');
    }
    const html = await readCapped(response, limits.maxBytes);
    response.destroy();
    return { kind: 'html', html, url };
  }
  return refused('too many redirects');
};
