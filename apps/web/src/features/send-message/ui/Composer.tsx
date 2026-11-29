import { useEffect, useRef, useState, type ClipboardEvent, type KeyboardEvent } from 'react';
import { useOutbox } from '../../../entities/outbox';
import { useRealtime } from '../../../entities/presence';
import { publicEnv } from '../../../config/env.public';
import { Button, FormError, inputClass } from '../../../shared/ui/controls';
import { fileSize } from '../../../shared/lib/format';
import { draftProblem, toEntry } from '../model/compose';
import { completeMention, stepped, typedMention } from '../model/mention';
import { useMentions } from '../model/useMentions';
import { Mentions } from './Mentions';

export interface ComposerProps {
  readonly chatId: number;
  readonly reply: { readonly seq: number; readonly preview: string } | null;
  readonly onCancelReply: () => void;
  /** Group chats offer member names after `@`. */
  readonly group: boolean;
}

export const Composer = ({ chatId, reply, onCancelReply, group }: ComposerProps) => {
  const { outbox, flush } = useOutbox();
  const { typing } = useRealtime();
  const [text, setText] = useState('');
  const [files, setFiles] = useState<File[]>([]);
  const [problem, setProblem] = useState<string | null>(null);
  const picker = useRef<HTMLInputElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const [active, setActive] = useState(0);
  const [dismissed, setDismissed] = useState<string | null>(null);
  const typed = group ? typedMention(text) : null;
  const offered = useMentions(chatId, typed);
  const names = typed === dismissed ? [] : offered;
  const chosen = names[Math.min(active, names.length - 1)];
  // Not on touch screens, where focus would raise the keyboard over what is being read.
  const focusField = () => {
    if (window.matchMedia('(pointer: fine)').matches) field.current?.focus();
  };

  const write = (value: string) => {
    setText(value);
    setActive(0);
    setDismissed(null);
    void outbox.saveDraft(chatId, value);
  };
  useEffect(() => {
    let current = true;
    void outbox.draft(chatId).then((draft) => {
      if (current) setText((typed) => typed || draft);
    });
    return () => {
      current = false;
    };
  }, [chatId, outbox]);
  // Ready to type on opening a chat and on choosing Reply.
  useEffect(focusField, [chatId, reply?.seq]);
  const paste = (event: ClipboardEvent) => {
    const pasted = Array.from(event.clipboardData.files);
    // Copied cells and documents come with a picture of themselves: the text is meant.
    if (pasted.length === 0 || event.clipboardData.types.includes('text/plain')) return;
    event.preventDefault();
    setFiles((all) => [...all, ...pasted]);
  };

  const submit = async (event?: { preventDefault: () => void }) => {
    event?.preventDefault();
    const draft = { chatId, text, files, replyToSeq: reply?.seq };
    const found = draftProblem(draft, {
      maxBytes: publicEnv.NEXT_PUBLIC_FILE_MAX_BYTES,
      maxFiles: 10,
    });
    setProblem(found);
    if (found) return;
    write('');
    setFiles([]);
    onCancelReply();
    // After the Send button too, the next message can be typed at once.
    focusField();
    // Stored on the device first; sending happens from there.
    await outbox.put(toEntry(draft, Date.now()));
    flush();
  };
  const complete = (name: string) => {
    write(completeMention(text, name));
    field.current?.focus();
  };
  /** Keys that belong to the list of names while it is open. */
  const mentionKey = (event: KeyboardEvent): boolean => {
    if (!chosen || event.nativeEvent.isComposing || event.shiftKey) return false;
    if (event.key === 'ArrowDown' || event.key === 'ArrowRight') {
      setActive(stepped(active, 1, names.length));
    } else if (event.key === 'ArrowUp' || event.key === 'ArrowLeft') {
      setActive(stepped(active, -1, names.length));
    } else if (event.key === 'Enter' || event.key === 'Tab') complete(chosen);
    else if (event.key === 'Escape') setDismissed(typed);
    else return false;
    return true;
  };
  const keys = (event: KeyboardEvent) => {
    if (mentionKey(event)) {
      event.preventDefault();
      return;
    }
    if (event.key === 'Escape' && reply && !event.nativeEvent.isComposing) {
      onCancelReply();
      return;
    }
    if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return;
    event.preventDefault();
    void submit();
  };

  return (
    <form
      onSubmit={(e) => void submit(e)}
      className="border-t border-slate-200 p-2 dark:border-slate-700"
    >
      {reply && (
        <div className="mb-1 flex items-center gap-2 border-l-2 border-sky-500 pl-2 text-sm">
          <span className="min-w-0 flex-1 truncate">Replying to: {reply.preview}</span>
          <Button variant="ghost" onClick={onCancelReply} aria-label="Cancel reply">
            ✕
          </Button>
        </div>
      )}
      {files.length > 0 && (
        <ul className="mb-1 flex flex-wrap gap-1 text-sm">
          {files.map((file, index) => (
            <li
              key={`${file.name}-${index}`}
              className="rounded bg-slate-200 px-2 py-0.5 dark:bg-slate-700"
            >
              {file.name} ({fileSize(file.size)})
              <button
                type="button"
                aria-label={`Remove ${file.name}`}
                className="ml-1"
                onClick={() => setFiles(files.filter((_, i) => i !== index))}
              >
                ✕
              </button>
            </li>
          ))}
        </ul>
      )}
      <FormError message={problem} />
      {names.length > 0 && (
        <Mentions names={names} active={Math.min(active, names.length - 1)} onChoose={complete} />
      )}
      <div className="flex items-end gap-1">
        <input
          ref={picker}
          type="file"
          multiple
          hidden
          data-testid="file-input"
          onChange={(event) => {
            setFiles([...files, ...Array.from(event.target.files ?? [])]);
            event.target.value = '';
          }}
        />
        <Button variant="ghost" onClick={() => picker.current?.click()} aria-label="Attach files">
          📎
        </Button>
        <textarea
          ref={field}
          onPaste={paste}
          aria-label="Message"
          placeholder="Message"
          rows={Math.min(5, text.split('\n').length)}
          className={`${inputClass} resize-none`}
          value={text}
          onKeyDown={keys}
          onChange={(event) => {
            write(event.target.value);
            if (event.target.value) typing(chatId);
          }}
        />
        <Button type="submit">Send</Button>
      </div>
    </form>
  );
};
