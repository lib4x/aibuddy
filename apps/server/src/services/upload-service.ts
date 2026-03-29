import { createWriteStream, mkdirSync } from "node:fs";
import { join } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { eq } from "drizzle-orm";

import { createLogger } from "@/lib/logger";
import type { Database } from "@/db";
import { upload } from "@/db/schema";

const log = createLogger("upload-service");

const UPLOAD_DIR = join(process.cwd(), "uploads");

export function createUploadService(db: Database) {
  // Ensure upload directory exists
  mkdirSync(UPLOAD_DIR, { recursive: true });

  return {
    async upload(userId: string, file: File): Promise<{ id: string; url: string; filename: string }> {
      const id = crypto.randomUUID();
      const ext = file.name.includes(".") ? file.name.slice(file.name.lastIndexOf(".")) : "";
      const storedName = `${id}${ext}`;
      const storedPath = join(UPLOAD_DIR, storedName);

      // Write file to disk
      const buffer = Buffer.from(await file.arrayBuffer());
      const readable = Readable.from(buffer);
      const writable = createWriteStream(storedPath);
      await pipeline(readable, writable);

      const url = `/api/upload/${storedName}`;

      // Insert DB record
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
          storageType: "local",
        })
        .returning();

      log.info("upload.created", { id, filename: file.name, size: file.size });

      return { id: record.id, url, filename: file.name };
    },

    async getById(id: string) {
      return db.query.upload.findFirst({ where: eq(upload.id, id) });
    },
  };
}

export type UploadService = ReturnType<typeof createUploadService>;
