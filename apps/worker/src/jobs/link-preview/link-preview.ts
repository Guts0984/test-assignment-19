import { firstUrl } from '@messenger/shared/messages/text';
import { announceChat, messageChanged } from '../chat-change';
import { done, type Handler } from '../runner/handler';
import { parsePreview } from './domain/parse';
import { fetchPage } from './fetch';

/** Adds a preview of the first link, only to the version of the message that has it. */
export const linkPreview: Handler<'linkPreview'> = {
  run: async (deps, { chatId, seq, version }, { lastAttempt }) => {
    const { db, env, clock } = deps;
    const message = await db.message.findUnique({ where: { chatId_seq: { chatId, seq } } });
    const current = message?.version === version && message.state !== 'deleted';
    const url = current ? firstUrl(message.text ?? '') : null;
    if (!message || !url || message.linkPreview !== null) return done;
    // An unreachable page is retried, but a link that stays dead is the sender's, not a
    // failed job: anyone could fill the moderator's list with them.
    const page = await fetchPage(url, {
      timeoutMs: env.LINK_PREVIEW_TIMEOUT_MS,
      maxBytes: env.LINK_PREVIEW_MAX_BYTES,
      maxRedirects: env.LINK_PREVIEW_MAX_REDIRECTS,
      allowed: env.LINK_PREVIEW_TEST_ALLOW_HOSTS,
    }).catch((error: unknown) => {
      if (lastAttempt) return null;
      throw error;
    });
    const preview = page?.kind === 'html' ? parsePreview(page.html, url) : null;
    if (!preview) return done;
    const now = await clock.now();
    const written = await db.$transaction(async (tx) => {
      // Edited or deleted meanwhile, or already written by another run: leave it.
      const updated = await tx.$executeRaw`
        UPDATE messages SET link_preview = ${JSON.stringify(preview)}::jsonb, rev = rev + 1
        WHERE id = ${message.id} AND version = ${version} AND state <> 'deleted'
          AND link_preview IS NULL`;
      if (updated > 0) await messageChanged(tx, message, now);
      return updated > 0;
    });
    if (written) await announceChat(deps, message.chatId);
    return done;
  },
};
