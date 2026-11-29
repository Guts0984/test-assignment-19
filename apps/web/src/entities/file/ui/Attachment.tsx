import type { Attachment as File } from '@messenger/shared/schemas/entities';
import { useState } from 'react';
import { fileSize } from '../../../shared/lib/format';
import { errorText } from '../../../shared/lib/form-errors';
import { fileUrl, useFileUrl } from '../api/link';

const Thumbnail = ({ file }: { readonly file: File }) => {
  const link = useFileUrl(file.fileId, file.hasThumbnail ? 'thumbnail' : 'original');
  if (!link.data)
    return <span className="block size-24 animate-pulse rounded bg-slate-300 dark:bg-slate-600" />;
  return <img src={link.data} alt={file.name} className="max-h-60 max-w-full rounded" />;
};

/** Opening asks for a fresh link, so access is checked at that moment. */
export const Attachment = ({ file }: { readonly file: File }) => {
  const [problem, setProblem] = useState<string | null>(null);
  const open = async () => {
    setProblem(null);
    try {
      const anchor = document.createElement('a');
      anchor.href = await fileUrl(file.fileId, 'original');
      anchor.target = '_blank';
      anchor.rel = 'noopener noreferrer';
      anchor.click();
    } catch (error) {
      setProblem(errorText(error));
    }
  };
  return (
    <div className="my-1">
      <button
        type="button"
        onClick={() => void open()}
        className="block max-w-full text-left"
        aria-label={`Open ${file.name}`}
      >
        {file.kind === 'image' ? (
          <Thumbnail file={file} />
        ) : (
          <span className="flex items-center gap-2 rounded border border-slate-300 px-2 py-1 text-sm dark:border-slate-600">
            📄 <span className="break-all">{file.name}</span>{' '}
            <span className="shrink-0 text-slate-500">{fileSize(file.size)}</span>
          </span>
        )}
      </button>
      {problem && (
        <span role="alert" className="text-sm text-rose-600">
          {problem}
        </span>
      )}
    </div>
  );
};
