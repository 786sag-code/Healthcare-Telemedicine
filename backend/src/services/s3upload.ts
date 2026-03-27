import { S3Client, PutObjectCommand } from "@aws-sdk/client-s3";
import { randomBytes } from "node:crypto";

let client: S3Client | null = null;

function getClient(): S3Client | null {
  const region = process.env.AWS_REGION;
  if (!region || !process.env.S3_BUCKET) return null;
  if (!client) {
    client = new S3Client({ region });
  }
  return client;
}

export async function uploadBufferToS3(
  keyPrefix: string,
  body: Buffer,
  contentType: string,
): Promise<{ bucket: string; key: string } | null> {
  const c = getClient();
  const bucket = process.env.S3_BUCKET;
  if (!c || !bucket) return null;
  const key = `${keyPrefix}/${randomBytes(16).toString("hex")}`;
  await c.send(
    new PutObjectCommand({
      Bucket: bucket,
      Key: key,
      Body: body,
      ContentType: contentType,
      ServerSideEncryption: process.env.S3_SSE === "aws:kms" ? "aws:kms" : "AES256",
    }),
  );
  return { bucket, key };
}
