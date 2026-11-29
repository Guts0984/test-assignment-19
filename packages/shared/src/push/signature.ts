import { createHmac, timingSafeEqual } from 'node:crypto';

/** Headers of a push request. Server-side only. */
export const SIGNATURE_HEADER = 'x-push-signature';
export const TIMESTAMP_HEADER = 'x-push-timestamp';
/** A signed request older or newer than this is refused, which bounds replays. */
export const SIGNATURE_TOLERANCE_MS = 5 * 60_000;

export const signPush = (secret: string, timestamp: string, body: string): string =>
  createHmac('sha256', secret).update(`${timestamp}.${body}`).digest('hex');

export const isSignedPush = (
  secret: string,
  headers: { readonly signature?: string | undefined; readonly timestamp?: string | undefined },
  body: string,
  now: number,
): boolean => {
  const { signature, timestamp } = headers;
  if (!signature || !timestamp || !/^\d{1,15}$/.test(timestamp)) return false;
  if (Math.abs(now - Number(timestamp)) > SIGNATURE_TOLERANCE_MS) return false;
  const expected = Buffer.from(signPush(secret, timestamp, body));
  const actual = Buffer.from(signature);
  return expected.length === actual.length && timingSafeEqual(expected, actual);
};
