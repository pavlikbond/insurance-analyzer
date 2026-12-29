import { S3Client, DeleteObjectCommand, GetObjectCommand } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { appConfig } from "../config/index.js";
import type { Contract } from "../db/schema.js";

type StoredFile = Pick<Contract, "s3Bucket" | "s3Key">;

export const s3Client = new S3Client({
  region: appConfig.aws.region,
  credentials: {
    accessKeyId: appConfig.aws.accessKeyId,
    secretAccessKey: appConfig.aws.secretAccessKey,
  },
});

/** Presigned download URL (1 hour). Undefined if the policy was deleted or signing fails, so callers can leave the link out. */
export async function getPolicyDownloadUrl(
  policy: (StoredFile & Pick<Contract, "isDeleted">) | null
): Promise<string | undefined> {
  if (!policy || policy.isDeleted) return undefined;
  try {
    const command = new GetObjectCommand({ Bucket: policy.s3Bucket, Key: policy.s3Key });
    return await getSignedUrl(s3Client, command, { expiresIn: 3600 });
  } catch (error) {
    console.error("[S3] Failed to create presigned URL", error);
    return undefined;
  }
}

/** Permanently deletes a policy's PDF. Succeeds if it is already gone, so a failed delete can be retried. */
export async function deletePolicyFile(policy: StoredFile): Promise<void> {
  await s3Client.send(new DeleteObjectCommand({ Bucket: policy.s3Bucket, Key: policy.s3Key }));
}
