import { createWriteStream, mkdirSync } from "node:fs";
import { join } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";

import type { FileStorage } from "@zapvol/backend";

import type { R2Client } from "@/lib/r2";

const UPLOAD_DIR = join(process.cwd(), "uploads");

/**
 * Server storage adapter — R2 cloud or local filesystem fallback.
 */
export function createR2FileStorage(r2: R2Client): FileStorage {
  if (!r2.enabled) {
    mkdirSync(UPLOAD_DIR, { recursive: true });
  }

  return {
    async store(buffer, filename, options) {
      const prefix = options?.prefix ?? "files";

      if (r2.enabled) {
        const key = `${prefix}/${filename}`;
        const url = await r2.upload(key, buffer, options?.mediaType);
        return {
          url,
          path: key,
          storageType: "r2",
          bucket: process.env.R2_BUCKET_NAME ?? null,
        };
      }

      const storedPath = join(UPLOAD_DIR, filename);
      const readable = Readable.from(buffer);
      const writable = createWriteStream(storedPath);
      await pipeline(readable, writable);

      return {
        url: `/api/upload/${filename}`,
        path: storedPath,
        storageType: "local",
        bucket: null,
      };
    },
  };
}
