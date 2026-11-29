import { email } from './email/email';
import { fanout } from './fanout/fanout';
import { fileDelete } from './file-delete/file-delete';
import { imagePreview } from './image-preview/image-preview';
import { linkPreview } from './link-preview/link-preview';
import { push } from './push/push';
import type { Handlers } from './runner/handler';

export const handlers: Handlers = {
  messageFanout: fanout,
  pushSend: push,
  linkPreview,
  imagePreview,
  fileDelete,
  email,
};
