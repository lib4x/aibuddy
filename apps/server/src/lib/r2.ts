import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  NoSuchKey,
  NotFound,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";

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

/**
 * Async-iterable + Buffer-yielding stream body (the AWS SDK returns
 * `StreamingBlobPayloadOutputTypes` which is the right shape but not the right
 * name). We narrow to the runtime shape we actually use.
 */
async function streamToBuffer(stream: unknown): Promise<Buffer> {
  // Node.js Readable / AWS SDK GetObject body — both expose async iteration.
  if (stream && typeof (stream as AsyncIterable<Uint8Array>)[Symbol.asyncIterator] === "function") {
    const chunks: Buffer[] = [];
    for await (const chunk of stream as AsyncIterable<Uint8Array>) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    }
    return Buffer.concat(chunks);
  }
  // Browser-style ReadableStream — rare in server context, but defensive.
  if (
    stream &&
    typeof (stream as { transformToByteArray?: () => Promise<Uint8Array> }).transformToByteArray === "function"
  ) {
    const bytes = await (stream as { transformToByteArray: () => Promise<Uint8Array> }).transformToByteArray();
    return Buffer.from(bytes);
  }
  throw new Error("Unsupported R2 response body stream");
}

export interface R2ListedObject {
  key: string;
  size: number;
  lastModified?: Date;
}

export function createR2Client(config: R2Config | null = getConfigFromEnv()) {
  if (!config) {
    return {
      enabled: false as const,
      publicUrl: "",
      async upload(): Promise<never> {
        throw new Error("R2 is not configured");
      },
      async get(): Promise<never> {
        throw new Error("R2 is not configured");
      },
      async list(): Promise<never> {
        throw new Error("R2 is not configured");
      },
      async delete(): Promise<never> {
        throw new Error("R2 is not configured");
      },
      async head(): Promise<never> {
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

    /**
     * Fetch one object as a Buffer. Returns `null` for a missing key — callers
     * (skill storage) treat missing as "not found" rather than an exception.
     * Any other error (network, auth) still throws.
     */
    async get(key: string): Promise<Buffer | null> {
      try {
        const result = await client.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
        if (!result.Body) return null;
        return await streamToBuffer(result.Body);
      } catch (err) {
        if (err instanceof NoSuchKey || (err as { name?: string }).name === "NoSuchKey") return null;
        throw err;
      }
    },

    /**
     * List every object under `prefix`, paginating through the 1000-entry
     * batches R2 returns. Result is the flat object list — the storage layer
     * groups by skill name via a slash split.
     */
    async list(prefix: string): Promise<R2ListedObject[]> {
      const out: R2ListedObject[] = [];
      let continuationToken: string | undefined;
      do {
        const result = await client.send(
          new ListObjectsV2Command({
            Bucket: bucket,
            Prefix: prefix,
            ContinuationToken: continuationToken,
          }),
        );
        for (const obj of result.Contents ?? []) {
          if (!obj.Key) continue;
          out.push({ key: obj.Key, size: obj.Size ?? 0, lastModified: obj.LastModified });
        }
        continuationToken = result.IsTruncated ? result.NextContinuationToken : undefined;
      } while (continuationToken);
      return out;
    },

    /** Delete one object. Idempotent — missing key is not an error. */
    async delete(key: string): Promise<void> {
      await client.send(new DeleteObjectCommand({ Bucket: bucket, Key: key }));
    },

    /**
     * Existence + size probe without downloading. Returns `null` when the
     * object is absent, the size record otherwise.
     */
    async head(key: string): Promise<{ size: number } | null> {
      try {
        const result = await client.send(new HeadObjectCommand({ Bucket: bucket, Key: key }));
        return { size: result.ContentLength ?? 0 };
      } catch (err) {
        if (err instanceof NotFound || (err as { name?: string }).name === "NotFound") return null;
        if ((err as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode === 404) return null;
        throw err;
      }
    },
  };
}

export type R2Client = ReturnType<typeof createR2Client>;
