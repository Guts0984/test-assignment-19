import {
  CreateBucketCommand,
  HeadBucketCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { PLACEHOLDERS } from '../domain/messages';

export interface StorageOptions {
  readonly endpoint: string;
  readonly region: string;
  readonly bucket: string;
  readonly accessKey: string;
  readonly secretKey: string;
}

/** Creates the bucket and the objects that seeded attachments point to. */
export const uploadPlaceholders = async (options: StorageOptions): Promise<void> => {
  const client = new S3Client({
    endpoint: options.endpoint,
    region: options.region,
    forcePathStyle: true,
    credentials: { accessKeyId: options.accessKey, secretAccessKey: options.secretKey },
  });
  try {
    await client
      .send(new HeadBucketCommand({ Bucket: options.bucket }))
      .catch(() => client.send(new CreateBucketCommand({ Bucket: options.bucket })));
    for (const file of PLACEHOLDERS) {
      await client.send(
        new PutObjectCommand({ Bucket: options.bucket, Key: file.key, Body: file.body }),
      );
    }
  } finally {
    client.destroy();
  }
};
