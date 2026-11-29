import type { Readable } from 'node:stream';
import type { Auth } from '../../../common/auth';
import { apiError } from '../../../common/api-error';
import type { Deps } from '../../core/deps';
import { isFileCookie, isValidLink, signLink, type LinkClaims, type Variant } from '../domain/link';
import { requireFileAccess } from './access';

/** Issues a short-lived link after checking that the caller can read the file now. */
export const issueLink = async (deps: Deps, auth: Auth, fileId: number, variant: Variant) => {
  const file = await requireFileAccess(deps.db, auth.userId, fileId);
  if (variant === 'thumbnail' && file.thumbnailKey === null) throw apiError('FILE_NOT_FOUND');
  const now = await deps.clock.now();
  const claims: LinkClaims = {
    fileId,
    variant,
    userId: Number(auth.userId),
    sessionId: Number(auth.sessionId),
    expiresAt: now.getTime() + deps.env.FILE_LINK_TTL_SECONDS * 1000,
  };
  const query = new URLSearchParams({
    v: variant,
    u: String(claims.userId),
    s: String(claims.sessionId),
    e: String(claims.expiresAt),
    sig: signLink(deps.env.FILE_LINK_SIGNING_SECRET, claims),
  });
  return {
    url: `/api/files/${fileId}/content?${query.toString()}`,
    expiresAt: new Date(claims.expiresAt).toISOString(),
  };
};

export interface Download {
  readonly body: Readable;
  readonly mime: string;
  readonly name: string;
  readonly inline: boolean;
}

/**
 * A link works only for the signed-in device it was made for, and every condition is
 * checked again here: session, ban, membership, history and the message itself.
 */
export const download = async (
  deps: Deps,
  claims: LinkClaims,
  signature: string,
  cookie: string,
): Promise<Download> => {
  const secret = deps.env.FILE_LINK_SIGNING_SECRET;
  const now = (await deps.clock.now()).getTime();
  const authentic =
    isValidLink(secret, claims, signature, now) &&
    isFileCookie(secret, cookie, claims.userId, claims.sessionId);
  if (!authentic) throw apiError('FILE_LINK_INVALID');
  const session = await deps.db.session.findUnique({ where: { id: claims.sessionId } });
  const user = await deps.db.user.findUnique({ where: { id: claims.userId } });
  const live =
    session && !session.revokedAt && session.userId === user?.id && user.bannedAt === null;
  if (!live) throw apiError('FILE_LINK_INVALID');
  const file = await requireFileAccess(deps.db, user.id, claims.fileId);
  const thumbnail = claims.variant === 'thumbnail';
  const key = thumbnail ? file.thumbnailKey : file.storageKey;
  const body = key ? await deps.storage.get(key) : null;
  if (!body) throw apiError('FILE_NOT_FOUND');
  return {
    body,
    // Thumbnails are produced by the worker as WebP.
    mime: thumbnail ? 'image/webp' : file.mime,
    name: file.name,
    inline: thumbnail || file.kind === 'image',
  };
};
