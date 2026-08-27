/**
 * Server upload-staging wiring.
 *
 * Picks the staging backend ONCE for the whole server: R2 when configured (the
 * production default — durable + instance-independent so an upload handled by API
 * node A is reachable when the task runs on node B), else local fs (dev / no R2
 * creds). Exported as a singleton so the attachment route, task-orchestrator, and
 * chat-execution-service all stage/seed/serve against the same store.
 *
 * Set `UPLOAD_STAGING=local` to force local fs even when R2 is configured.
 */

import { createLocalStagedUploadStore, type StagedUploadRef, type StagedUploadStore } from "@aibuddy/core";

import { createLogger } from "@/lib/logger";
import { createR2Client, type R2Client } from "@/lib/r2";

const log = createLogger("upload-staging");

/** R2 object key for a staged attachment. */
function r2Key(ref: StagedUploadRef): string {
  const ext = ref.filename.includes(".") ? ref.filename.slice(ref.filename.lastIndexOf(".")) : "";
  return `attachments/${ref.userId}/${ref.uploadId}${ext}`;
}

export function createR2StagedUploadStore(r2: R2Client): StagedUploadStore {
  return {
    async stage(ref, bytes, mediaType) {
      await r2.upload(r2Key(ref), bytes, mediaType);
    },
    async read(ref) {
      const bytes = await r2.get(r2Key(ref));
      if (!bytes) throw new Error(`Staged attachment not found: ${ref.uploadId}`);
      return bytes;
    },
  };
}

function selectStagedUploadStore(): StagedUploadStore {
  const r2 = createR2Client();
  if (process.env.UPLOAD_STAGING === "local" || !r2.enabled) {
    log.info("upload_staging.backend", { backend: "local" });
    return createLocalStagedUploadStore();
  }
  log.info("upload_staging.backend", { backend: "r2" });
  return createR2StagedUploadStore(r2);
}

/** Process-wide staging store — shared by attachment upload, seed, and serving. */
export const stagedUploads: StagedUploadStore = selectStagedUploadStore();
