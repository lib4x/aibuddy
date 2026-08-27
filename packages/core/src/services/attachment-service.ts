import { AppError } from "@aibuddy/errors";
import { getLogger } from "@aibuddy/logger";

import { sandboxUploadPath, type StagedUploadStore } from "../infra/upload-staging";
import type { UploadRecord, UploadRepository } from "../repositories/upload-repository";

/**
 * Attachment upload service — task/chat file attachments that the agent operates
 * on INSIDE the sandbox (read_file / scripts), not public R2 assets.
 *
 * Uploads happen at compose time, before the task (and its sandbox) exists, so
 * bytes go to a pluggable staging store (`StagedUploadStore` — R2 in prod, local fs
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

const log = getLogger("attachment-service");

export interface AttachmentService {
  /** Stage attachment bytes + insert an `upload` row; returns the sandbox path the file will have. */
  upload(userId: string, file: File): Promise<AttachmentResult>;
  /** Load an upload row by id. Throws NOT_FOUND. */
  getById(id: string): Promise<UploadRecord>;
}

export function createAttachmentService(repo: UploadRepository, stagedUploads: StagedUploadStore): AttachmentService {
  return {
    async upload(userId: string, file: File): Promise<AttachmentResult> {
      const id = crypto.randomUUID();
      const filename = file.name;
      const mediaType = file.type || "application/octet-stream";
      const buffer = Buffer.from(await file.arrayBuffer());

      await stagedUploads.stage({ userId, uploadId: id, filename }, buffer, mediaType);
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
