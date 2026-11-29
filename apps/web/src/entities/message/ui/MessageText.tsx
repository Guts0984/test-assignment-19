import { textParts } from '../../../shared/lib/safe-link';

/** User text: rendered as text, with web links made clickable. */
export const MessageText = ({ text }: { readonly text: string }) => (
  <span className="break-words whitespace-pre-wrap">
    {textParts(text).map((part, index) =>
      part.kind === 'link' ? (
        <a
          key={index}
          href={part.href}
          target="_blank"
          rel="noopener noreferrer"
          className="underline"
        >
          {part.value}
        </a>
      ) : part.kind === 'mention' ? (
        <strong key={index} className="font-semibold text-sky-700 dark:text-sky-300">
          {part.value}
        </strong>
      ) : (
        part.value
      ),
    )}
  </span>
);
