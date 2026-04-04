import { createWriteStream, mkdirSync } from "node:fs";
import { join } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { eq } from "drizzle-orm";

import { createLogger } from "@/lib/logger";
import type { R2Client } from "@/lib/r2";
import type { Database } from "@/db";
import { upload } from "@/db/schema";

const log = createLogger("upload-service");

const UPLOAD_DIR = join(process.cwd(), "uploads");

export function createUploadService(db: Database, r2: R2Client) {
  // Ensure local upload directory exists (fallback)
  if (!r2.enabled) {
    mkdirSync(UPLOAD_DIR, { recursive: true });
  }

  return {
    async upload(
      userId: string,
      file: File,
      options?: { prefix?: string },
    ): Promise<{ id: string; url: string; filename: string }> {
      const id = crypto.randomUUID();
      const ext = file.name.includes(".") ? file.name.slice(file.name.lastIndexOf(".")) : "";
      const storedName = `${id}${ext}`;
      const prefix = options?.prefix ?? "files";
      const buffer = Buffer.from(await file.arrayBuffer());

      let url: string;
      let storedPath: string;
      let storageType: string;

      if (r2.enabled) {
        const key = `${prefix}/${storedName}`;
        url = await r2.upload(key, buffer, file.type || undefined);
        storedPath = key;
        storageType = "r2";
      } else {
        storedPath = join(UPLOAD_DIR, storedName);
        const readable = Readable.from(buffer);
        const writable = createWriteStream(storedPath);
        await pipeline(readable, writable);
        url = `/api/upload/${storedName}`;
        storageType = "local";
      }

      const [record] = await db
        .insert(upload)
        .values({
          id,
          userId,
          path: storedPath,
          filename: file.name,
          mediaType: file.type || null,
          sizeBytes: file.size,
          url,
          storageType,
          bucket: r2.enabled ? (process.env.R2_BUCKET_NAME ?? null) : null,
        })
        .returning();

      log.info("upload.created", { id, filename: file.name, size: file.size, storageType });

      return { id: record.id, url, filename: file.name };
    },

    async getById(id: string) {
      return db.query.upload.findFirst({ where: eq(upload.id, id) });
    },
  };
}

export type UploadService = ReturnType<typeof createUploadService>;
