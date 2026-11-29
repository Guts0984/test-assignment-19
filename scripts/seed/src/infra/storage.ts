import { createStorage, type StorageOptions } from '@messenger/storage/storage';
import { PLACEHOLDERS } from '../domain/messages';

/** Creates the bucket and the objects that seeded attachments point to. */
export const uploadPlaceholders = async (options: StorageOptions): Promise<void> => {
  const storage = createStorage(options);
  try {
    await storage.ensureBucket();
    for (const file of PLACEHOLDERS) await storage.put(file.key, file.body);
  } finally {
    storage.close();
  }
};
