import type { SenderState } from '@messenger/shared/message-state/sender';
import type { Message } from '@messenger/shared/schemas/entities';
import { Attachment } from '../../../entities/file';
import { MessageText, StatusMark } from '../../../entities/message';
import { cx } from '../../../shared/lib/classes';
import { fullTime, shortTime } from '../../../shared/lib/format';
import { safeHref } from '../../../shared/lib/safe-link';
import type { ReactNode } from 'react';

export interface BubbleProps {
  readonly message: Message;
  readonly own: boolean;
  readonly showSender: boolean;
  readonly status: SenderState | null;
  readonly quote: string;
  readonly myReaction: string | null;
  readonly highlighted: boolean;
  readonly menu: ReactNode;
  readonly onQuote: (seq: number) => void;
  readonly onReact: (emoji: string | null) => void;
}

const LinkCard = ({ preview }: { readonly preview: NonNullable<Message['linkPreview']> }) => {
  const href = safeHref(preview.url);
  const body = (
    <>
      <strong className="block break-words">{preview.title}</strong>
      {preview.description && (
        <span className="line-clamp-3 break-words text-slate-600 dark:text-slate-300">
          {preview.description}
        </span>
      )}
    </>
  );
  return (
    <div data-testid="link-preview" className="mt-1 border-l-2 border-sky-500 pl-2 text-sm">
      {href ? (
        <a href={href} target="_blank" rel="noopener noreferrer">
          {body}
        </a>
      ) : (
        body
      )}
    </div>
  );
};

export const Bubble = (props: BubbleProps) => {
  const { message, own, status, myReaction } = props;
  const deleted = message.state === 'deleted';
  return (
    <div
      data-testid="message"
      data-seq={message.seq}
      data-state={message.state}
      className={cx('flex px-3 py-0.5', own ? 'justify-end' : 'justify-start')}
    >
      <div
        className={cx(
          'max-w-[85%] min-w-0 rounded-2xl px-3 py-1.5 shadow-sm',
          own ? 'bg-sky-100 dark:bg-sky-900' : 'bg-white dark:bg-slate-800',
          props.highlighted && 'ring-2 ring-amber-400',
        )}
      >
        {props.showSender && (
          <div className="text-sm font-semibold text-sky-700 dark:text-sky-300">
            {message.senderName}
          </div>
        )}
        {message.forwardedFrom && (
          <div className="text-xs text-slate-500">
            Forwarded from {message.forwardedFrom.username}
          </div>
        )}
        {message.replyTo && (
          <button
            type="button"
            onClick={() => props.onQuote(message.replyTo?.seq ?? 0)}
            className="mb-1 block max-w-full truncate border-l-2 border-sky-500 pl-2 text-left text-sm text-slate-600 dark:text-slate-300"
          >
            {props.quote}
          </button>
        )}
        {deleted ? (
          <em className="text-slate-500">Message deleted</em>
        ) : (
          <>
            {message.attachments.map((file) => (
              <Attachment key={file.fileId} file={file} />
            ))}
            {message.text !== null && <MessageText text={message.text} />}
            {message.linkPreview && <LinkCard preview={message.linkPreview} />}
          </>
        )}
        {Object.keys(message.reactions).length > 0 && (
          <div className="mt-1 flex flex-wrap gap-1">
            {Object.entries(message.reactions).map(([emoji, count]) => (
              <button
                key={emoji}
                type="button"
                data-testid="reaction"
                aria-pressed={myReaction === emoji}
                onClick={() => props.onReact(myReaction === emoji ? null : emoji)}
                className={cx(
                  'rounded-full border px-2 text-sm',
                  myReaction === emoji
                    ? 'border-sky-500 bg-sky-50 dark:bg-sky-950'
                    : 'border-slate-300 dark:border-slate-600',
                )}
              >
                {emoji} {count}
              </button>
            ))}
          </div>
        )}
        <div className="flex items-center justify-end gap-1 text-xs text-slate-500">
          {message.state === 'edited' && <span>edited</span>}
          <time title={fullTime(message.createdAt)}>
            {shortTime(message.createdAt, Date.now())}
          </time>
          {own && status && !deleted && <StatusMark status={status} />}
          {props.menu}
        </div>
      </div>
    </div>
  );
};
