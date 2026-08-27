/**
 * Upload staging — bridges the "upload happens before the task exists" gap.
 *
 * Task/chat attachments are uploaded during compose (`/api/attachments`), BEFORE
 * the task — and therefore its sandbox — exists. So uploads cannot be written
 * straight into the sandbox. Instead they land in a **staging** store keyed by
 * `(userId, uploadId)`; the message file part records the path the file WILL
 * occupy inside the sandbox (`/uploads/{uploadId}/{filename}`). When the task
 * actually runs, `seedUploadsIntoSandbox` (called from the orchestrator after the
 * sandbox is ready, before the agent loop) copies the staged bytes into the
 * sandbox at that path — so `read_file` / shell reach them in-sandbox.
 *
 * Staging is durable across runs (idempotent seed) and also backs the UI
 * attachment-serving endpoint (`GET /api/attachments/:id`).
 *
 * `StagedUploadStore` is an abstraction with two implementations:
 *   - local fs (`createLocalStagedUploadStore`) — single-node / shared-volume dev.
 *   - R2 object storage (`createR2StagedUploadStore`, server-side) — the production
 *     default: durable, instance-independent, so an upload handled by API node A
 *     is reachable when the task runs on node B, and ready for remote sandboxes.
 *
 * The seed copies bytes via `uploads.read()` → sandbox write, so it works for any
 * backend. NOTE: the sandbox write is node-local only for now; remote sandboxes
 * (daytona / e2b) need byte-push through their own file API — the seam is the
 * `sandbox.type` guard in `seedUploadsIntoSandbox`.
 */

import fsp from "fs/promises";
import path from "path";

import type { Logger } from "@aibuddy/logger";
import { noopLogger } from "@aibuddy/logger";
import type { ISandbox } from "@aibuddy/sandbox";
import { getUploadStagingDir } from "@aibuddy/sandbox";

/** Directory under the sandbox workspace where seeded uploads live. */
const SANDBOX_UPLOAD_DIR = "uploads";

/** Identifies one staged upload across stage / read / seed. */
export interface StagedUploadRef {
  userId: string;
  uploadId: string;
  filename: string;
}

/**
 * Pluggable holding store for uploaded bytes before the sandbox exists.
 * Implementations: local fs (dev) and R2 (prod) — see module header.
 */
export interface StagedUploadStore {
  /** Persist uploaded bytes. */
  stage(ref: StagedUploadRef, bytes: Buffer, mediaType: string): Promise<void>;
  /** Read staged bytes back (for sandbox seeding + UI serving). */
  read(ref: StagedUploadRef): Promise<Buffer>;
}

/** File extension (incl. dot) from a filename, or "" if none. */
function extOf(filename: string): string {
  const i = filename.lastIndexOf(".");
  return i >= 0 ? filename.slice(i) : "";
}

/**
 * The path the file occupies inside the sandbox, **relative to the workspace
 * root** (`uploads/{uploadId}/{filename}`) — NO leading slash.
 *
 * Why relative: the top-level NodeSandbox does NOT chroot, so a leading-slash
 * path like `/uploads/x` is treated as a real absolute path, fails the
 * under-workspace check, and silently resolves back to the workspace root (a
 * directory → EISDIR on read). A workspace-relative path resolves correctly via
 * `join(workspace, path)`, and if the agent prepends its workspace root
 * (per the "use absolute paths" prompt) the result is still under-root and
 * resolves — both forms work; only the fake-absolute form breaks.
 *
 * The uploadId subdir guarantees uniqueness even when two uploads share a
 * filename, while keeping the human-readable name as the leaf (`report.pdf`).
 */
export function sandboxUploadPath(uploadId: string, filename: string): string {
  return `${SANDBOX_UPLOAD_DIR}/${uploadId}/${filename}`;
}

// ── Local-fs staging (single-node / shared-volume) ──────────────────────────

function localStagingPath(ref: StagedUploadRef): string {
  return path.join(getUploadStagingDir(ref.userId), `${ref.uploadId}${extOf(ref.filename)}`);
}

export function createLocalStagedUploadStore(): StagedUploadStore {
  return {
    async stage(ref, bytes) {
      const dest = localStagingPath(ref);
      await fsp.mkdir(path.dirname(dest), { recursive: true });
      await fsp.writeFile(dest, bytes);
    },
    async read(ref) {
      return fsp.readFile(localStagingPath(ref));
    },
  };
}

// ── Seed: staging → sandbox at run start ─────────────────────────────────────

/** A `{ type: "file" }` message part carrying a sandbox path + staging uploadId. */
interface SandboxFilePart {
  type: "file";
  path?: string;
  filename?: string;
  mediaType?: string;
  uploadId?: string;
}

function isSandboxFilePart(part: unknown): part is SandboxFilePart {
  return (
    !!part &&
    typeof part === "object" &&
    (part as { type?: unknown }).type === "file" &&
    typeof (part as { uploadId?: unknown }).uploadId === "string"
  );
}

/**
 * Materialize every staged upload referenced by a message into the task's
 * sandbox, so `read_file` / shell can reach them at the file part's `path`.
 *
 * Idempotent: skips files already present (re-runs / multi-turn reuse). A single
 * file's failure is logged and skipped — never aborts the run (worst case
 * degrades to the pre-fix behavior: the model sees the reference, file absent).
 */
export async function seedUploadsIntoSandbox(params: {
  sandbox: ISandbox;
  uploads: StagedUploadStore;
  userId: string;
  parts: readonly unknown[];
  log?: Logger;
}): Promise<void> {
  const { sandbox, uploads, userId, parts } = params;
  const log = params.log ?? noopLogger;

  const fileParts = parts.filter(isSandboxFilePart).filter((p) => p.uploadId && p.filename && p.path);
  if (fileParts.length === 0) return;

  // Remote sandboxes need byte-push through their own file API — not wired yet.
  if (sandbox.type !== "node") {
    log.warn("upload.seed_skipped_non_node", { sandboxType: sandbox.type, count: fileParts.length });
    return;
  }

  await sandbox.ensureReady();

  for (const part of fileParts) {
    const ref: StagedUploadRef = { userId, uploadId: part.uploadId!, filename: part.filename! };
    // `/uploads/{uploadId}/{filename}` → strip leading slash, join onto workspace.
    const dest = path.join(sandbox.workspace, part.path!.replace(/^[/\\]+/, ""));
    try {
      if (await exists(dest)) continue; // idempotent
      const bytes = await uploads.read(ref);
      await fsp.mkdir(path.dirname(dest), { recursive: true });
      await fsp.writeFile(dest, bytes);
      log.info("upload.seeded", { uploadId: ref.uploadId, dest });
    } catch (error) {
      log.warn("upload.seed_failed", { uploadId: ref.uploadId, filename: ref.filename, error });
    }
  }
}

async function exists(p: string): Promise<boolean> {
  return fsp.access(p).then(
    () => true,
    () => false,
  );
}
