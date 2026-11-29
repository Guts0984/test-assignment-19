import { uploadedSchema, type Uploaded } from '@messenger/shared/schemas/api/files';
import { apiFetch } from './fetcher';
import { getFilesUploadUrl } from './generated/files/files';

/** Uploads the raw file: the generated function would JSON-encode a binary body. */
export const uploadFile = async (
  file: Blob,
  name: string,
  purpose: 'attachment' | 'chatPhoto' = 'attachment',
): Promise<Uploaded> => {
  const reply = await apiFetch<unknown>(getFilesUploadUrl({ name, purpose }), {
    method: 'POST',
    headers: { 'content-type': 'application/octet-stream' },
    body: file,
  });
  return uploadedSchema.parse(reply);
};
