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
import { NodeHttpHandler } from "@smithy/node-http-handler";
import { HttpsProxyAgent } from "https-proxy-agent";

import { createLogger } from "@/lib/logger";

const log = createLogger("r2");

/**
 * Routes S3 traffic through the proxy when one is configured.
 *
 * The AWS SDK does not use Node's global fetch, so neither the http_proxy
 * variables nor NODE_USE_ENV_PROXY reach it — it opens sockets directly through
 * node:https. Where R2 is only reachable via a proxy that means every call hangs
 * until a timeout, and the first thing to notice is agent startup: it reads
 * skill metadata from R2, so the 30s agent-setup deadline fires and the failure
 * surfaces as "Timeout [agent-setup]" rather than as a network problem.
 *
 * Returns undefined with no proxy set, leaving the SDK's own default handler in
 * place — production reaches R2 directly and should not pay for an agent.
 */
function buildRequestHandler(): NodeHttpHandler | undefined {
  const proxyUrl = process.env.https_proxy ?? process.env.HTTPS_PROXY;
  if (!proxyUrl) return undefined;

  log.info("r2.proxy_enabled", { proxyUrl });
  return new NodeHttpHandler({ httpsAgent: new HttpsProxyAgent(proxyUrl) });
}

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

/**
 * Cloudflare R2 object-storage client — a discriminated union on `enabled`.
 * Callers narrow on `r2.enabled` before use; the disabled variant (no R2
 * configured) exposes the same surface but every operation throws.
 */
export interface R2ClientEnabled {
  enabled: true;
  /** Public base URL for uploaded objects ("" when not configured for public serving). */
  publicUrl: string;
  /** Upload an object; returns its public URL (or the key when no public URL is set). */
  upload(key: string, body: Buffer, contentType?: string): Promise<string>;
  /**
   * Fetch one object as a Buffer. Returns `null` for a missing key — callers
   * treat missing as "not found". Any other error (network, auth) still throws.
   */
  get(key: string): Promise<Buffer | null>;
  /** List every object under `prefix`, paginating R2's 1000-entry batches. */
  list(prefix: string): Promise<R2ListedObject[]>;
  /** Delete one object. Idempotent — a missing key is not an error. */
  delete(key: string): Promise<void>;
  /** Existence + size probe without downloading. `null` when the object is absent. */
  head(key: string): Promise<{ size: number } | null>;
}

/** Disabled variant — no R2 configured; every operation throws "R2 is not configured". */
export interface R2ClientDisabled {
  enabled: false;
  publicUrl: string;
  upload(key: string, body: Buffer, contentType?: string): Promise<never>;
  get(key: string): Promise<never>;
  list(prefix: string): Promise<never>;
  delete(key: string): Promise<never>;
  head(key: string): Promise<never>;
}

export type R2Client = R2ClientEnabled | R2ClientDisabled;

export function createR2Client(config: R2Config | null = getConfigFromEnv()): R2Client {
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
    requestHandler: buildRequestHandler(),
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

    async delete(key: string): Promise<void> {
      await client.send(new DeleteObjectCommand({ Bucket: bucket, Key: key }));
    },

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
