import { AppError } from "../app-error";
import type { FileStorage } from "../infra/file-storage";
import type { Logger } from "../logger";
import { noopLogger } from "../logger";
import type { UploadRecord, UploadRepository } from "../repositories/upload-repository";

export interface UploadResult {
  id: string;
  url: string;
  filename: string;
}

/**
 * General/public upload service (R2-backed) — agent avatars and similar assets
 * that need a durable public URL. Task/chat attachments do NOT use this; they go
 * through `createAttachmentService` (sandbox-staged, no R2).
 */
export function createUploadService(repo: UploadRepository, storage: FileStorage, log: Logger = noopLogger) {
  return {
    async upload(userId: string, file: File, options?: { prefix?: string }): Promise<UploadResult> {
      const id = crypto.randomUUID();
      const ext = file.name.includes(".") ? file.name.slice(file.name.lastIndexOf(".")) : "";
      const storedName = `${id}${ext}`;
      const buffer = Buffer.from(await file.arrayBuffer());

      // 1. Store file
      const storageResult = await storage.store(buffer, storedName, {
        prefix: options?.prefix,
        mediaType: file.type || undefined,
      });

      // 2. Insert DB record
      const record = await repo.insert({
        id,
        userId,
        path: storageResult.path,
        filename: file.name,
        mediaType: file.type || null,
        sizeBytes: file.size,
        url: storageResult.url,
        storageType: storageResult.storageType,
        bucket: storageResult.bucket,
      });

      log.info("upload.completed", { uploadId: id, userId, sizeBytes: file.size });
      return { id: record.id, url: storageResult.url, filename: file.name };
    },

    async getById(id: string): Promise<UploadRecord> {
      const record = await repo.getById(id);
      if (!record) throw AppError.notFound("Upload not found");
      return record;
    },
  };
}

export type UploadService = ReturnType<typeof createUploadService>;
