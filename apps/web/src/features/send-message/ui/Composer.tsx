import { useRef, useState, type KeyboardEvent } from 'react';
import { useOutbox } from '../../../entities/outbox';
import { useRealtime } from '../../../entities/presence';
import { publicEnv } from '../../../config/env.public';
import { Button, FormError, inputClass } from '../../../shared/ui/controls';
import { fileSize } from '../../../shared/lib/format';
import { draftProblem, toEntry } from '../model/compose';

export interface ComposerProps {
  readonly chatId: number;
  readonly reply: { readonly seq: number; readonly preview: string } | null;
  readonly onCancelReply: () => void;
}

export const Composer = ({ chatId, reply, onCancelReply }: ComposerProps) => {
  const { outbox, flush } = useOutbox();
  const { typing } = useRealtime();
  const [text, setText] = useState('');
  const [files, setFiles] = useState<File[]>([]);
  const [problem, setProblem] = useState<string | null>(null);
  const picker = useRef<HTMLInputElement>(null);

  const submit = async (event?: { preventDefault: () => void }) => {
    event?.preventDefault();
    const draft = { chatId, text, files, replyToSeq: reply?.seq };
    const found = draftProblem(draft, {
      maxBytes: publicEnv.NEXT_PUBLIC_FILE_MAX_BYTES,
      maxFiles: 10,
    });
    setProblem(found);
    if (found) return;
    setText('');
    setFiles([]);
    onCancelReply();
    // Stored on the device first; sending happens from there.
    await outbox.put(toEntry(draft, Date.now()));
    flush();
  };
  const keys = (event: KeyboardEvent) => {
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
          aria-label="Message"
          placeholder="Message"
          rows={Math.min(5, text.split('\n').length)}
          className={`${inputClass} resize-none`}
          value={text}
          onKeyDown={keys}
          onChange={(event) => {
            setText(event.target.value);
            if (event.target.value) typing(chatId);
          }}
        />
        <Button type="submit">Send</Button>
      </div>
    </form>
  );
};
