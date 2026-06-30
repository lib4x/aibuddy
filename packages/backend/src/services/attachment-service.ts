import { AppError } from "../app-error";
import type { Logger } from "../logger";
import { noopLogger } from "../logger";
import type { UploadRecord, UploadRepository } from "../repositories/upload-repository";
import { sandboxUploadPath, type UploadStaging } from "../infra/upload-staging";

/**
 * Attachment upload service — task/chat file attachments that the agent operates
 * on INSIDE the sandbox (read_file / scripts), not public R2 assets.
 *
 * Uploads happen at compose time, before the task (and its sandbox) exists, so
 * bytes go to a pluggable staging store (`UploadStaging` — R2 in prod, local fs
 * in dev); `path` is the address the file WILL have inside the sandbox once
 * `seedUploadsIntoSandbox` materializes it at run start. `getById` + staging back
 * the UI serving endpoint (`GET /api/attachments/:id`).
 *
 * Shares the `upload` table with the R2 `createUploadService` (avatars), keyed by
 * `storageType: "sandbox"` vs `"r2"`.
 */
export interface AttachmentResult {
  id: string;
  path: string;
  filename: string;
  mediaType: string;
}

export function createAttachmentService(repo: UploadRepository, staging: UploadStaging, log: Logger = noopLogger) {
  return {
    async upload(userId: string, file: File): Promise<AttachmentResult> {
      const id = crypto.randomUUID();
      const filename = file.name;
      const mediaType = file.type || "application/octet-stream";
      const buffer = Buffer.from(await file.arrayBuffer());

      await staging.stage({ userId, uploadId: id, filename }, buffer, mediaType);
      const path = sandboxUploadPath(id, filename);

      const record = await repo.insert({
        id,
        userId,
        path,
        filename,
        mediaType,
        sizeBytes: file.size,
        url: null,
        storageType: "sandbox",
      });

      log.info("attachment.staged", { uploadId: id, userId, sizeBytes: file.size });
      return { id: record.id, path: record.path, filename, mediaType };
    },

    async getById(id: string): Promise<UploadRecord> {
      const record = await repo.getById(id);
      if (!record) throw AppError.notFound("Attachment not found");
      return record;
    },
  };
}

export type AttachmentService = ReturnType<typeof createAttachmentService>;
