import { S3Client, GetObjectCommand } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { appConfig } from "../config/index.js";

export const s3Client = new S3Client({
  region: appConfig.aws.region,
  credentials: {
    accessKeyId: appConfig.aws.accessKeyId,
    secretAccessKey: appConfig.aws.secretAccessKey,
  },
});

/** Presigned download URL (1 hour). Returns undefined if signing fails so callers can degrade gracefully. */
export async function getPolicyDownloadUrl(bucket: string, key: string): Promise<string | undefined> {
  try {
    return await getSignedUrl(s3Client, new GetObjectCommand({ Bucket: bucket, Key: key }), { expiresIn: 3600 });
  } catch (error) {
    console.error("[S3] Failed to create presigned URL", error);
    return undefined;
  }
}
