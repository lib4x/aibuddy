import { PutObjectCommand, S3Client } from "@aws-sdk/client-s3";

import { createLogger } from "@/lib/logger";

const log = createLogger("r2");

interface R2Config {
  accountId: string;
  accessKeyId: string;
  secretAccessKey: string;
  bucket: string;
  publicUrl: string;
}

const REQUIRED_VARS = ["R2_ACCOUNT_ID", "R2_ACCESS_KEY_ID", "R2_SECRET_ACCESS_KEY", "R2_BUCKET_NAME"] as const;

function getConfigFromEnv(): R2Config | null {
  const values = REQUIRED_VARS.map((key) => [key, process.env[key]] as const);
  const set = values.filter(([, v]) => v);
  const missing = values.filter(([, v]) => !v);

  // None set → R2 disabled
  if (set.length === 0) return null;

  // Partial → misconfiguration
  if (missing.length > 0) {
    log.warn("r2.partial_config", {
      missing: missing.map(([k]) => k),
      message: "R2 partially configured — disabled. Set all required vars or remove them all.",
    });
    return null;
  }

  return {
    accountId: process.env.R2_ACCOUNT_ID!,
    accessKeyId: process.env.R2_ACCESS_KEY_ID!,
    secretAccessKey: process.env.R2_SECRET_ACCESS_KEY!,
    bucket: process.env.R2_BUCKET_NAME!,
    publicUrl: process.env.R2_PUBLIC_URL ?? "",
  };
}

export function createR2Client(config: R2Config | null = getConfigFromEnv()) {
  if (!config) {
    return {
      enabled: false as const,
      publicUrl: "",
      async upload(): Promise<never> {
        throw new Error("R2 is not configured");
      },
    };
  }

  const { accountId, accessKeyId, secretAccessKey, bucket, publicUrl } = config;

  const client = new S3Client({
    region: "auto",
    endpoint: `https://${accountId}.r2.cloudflarestorage.com`,
    credentials: { accessKeyId, secretAccessKey },
  });

  return {
    enabled: true as const,
    publicUrl,

    async upload(key: string, body: Buffer, contentType?: string): Promise<string> {
      await client.send(
        new PutObjectCommand({
          Bucket: bucket,
          Key: key,
          Body: body,
          ContentType: contentType || "application/octet-stream",
        }),
      );

      const url = publicUrl ? `${publicUrl}/${key}` : key;
      log.info("r2.uploaded", { key, size: body.length });
      return url;
    },
  };
}

export type R2Client = ReturnType<typeof createR2Client>;
