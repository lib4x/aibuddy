import { eq } from "drizzle-orm";

import type { UploadRepository } from "@aibuddy/backend";

import type { Database } from "@/db";
import { upload } from "@/db/schemas";

export function createUploadRepository(db: Database): UploadRepository {
  return {
    async insert(data) {
      const [record] = await db
        .insert(upload)
        .values({
          id: data.id,
          userId: data.userId,
          path: data.path,
          filename: data.filename,
          mediaType: data.mediaType,
          sizeBytes: data.sizeBytes,
          url: data.url,
          storageType: data.storageType,
          bucket: data.bucket ?? null,
        })
        .returning();

      return {
        id: record.id,
        userId: record.userId,
        path: record.path,
        filename: record.filename,
        mediaType: record.mediaType,
        sizeBytes: record.sizeBytes,
        url: record.url,
        storageType: record.storageType,
      };
    },

    async getById(id) {
      const row = await db.query.upload.findFirst({ where: eq(upload.id, id) });
      if (!row) return null;
      return {
        id: row.id,
        userId: row.userId,
        path: row.path,
        filename: row.filename,
        mediaType: row.mediaType,
        sizeBytes: row.sizeBytes,
        url: row.url,
        storageType: row.storageType,
      };
    },
  };
}
