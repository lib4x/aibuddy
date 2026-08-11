/**
 * Delivery service — the aggregation layer behind the `complete` tool.
 *
 * On a successful `complete`, `recordDelivery` materializes each delivered file's bytes
 * into FileStorage (durable — survives sandbox teardown) and upserts a per-(hostId, path)
 * artifact row plus an append-only delivery event. Serving reads bytes back from FileStorage
 * (auth-gated), NOT from a live sandbox, so deliverables outlive the task's sandbox.
 *
 * "Keep only latest": the storage key is derived from a stable per-(hostId, path) artifact id,
 * so re-delivering the same file overwrites the same object — no version accumulation, no GC.
 */

import { basename, extname } from "node:path";

import type { ArtifactContent, Delivery, DeliveryArtifact, DeliveryArtifactListItem } from "@aibuddy/common";

import { AppError } from "../app-error";
import type { FileStorage } from "../infra/file-storage";
import type { ISandbox } from "../infra/sandbox";
import { getLogger } from "../logger";
import type { DeliveryRepository } from "../repositories/delivery-repository";

const log = getLogger("delivery-service");

/** Text-preview cap — mirrors task-service's artifact preview. */
const PREVIEW_MAX_LINES = 5000;

/** Files larger than this are recorded but not byte-copied (agent-loop memory guard). */
const MAX_MATERIALIZE_BYTES = 25 * 1024 * 1024;

const MEDIA_TYPES: Record<string, string> = {
  md: "text/markdown",
  txt: "text/plain",
  csv: "text/csv",
  json: "application/json",
  yaml: "text/yaml",
  yml: "text/yaml",
  html: "text/html",
  pdf: "application/pdf",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  svg: "image/svg+xml",
  webp: "image/webp",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  zip: "application/zip",
  mp4: "video/mp4",
};

function guessMediaType(path: string): string | null {
  const ext = extname(path).slice(1).toLowerCase();
  return MEDIA_TYPES[ext] ?? null;
}

/** One validated artifact from a `complete` call. */
export interface RecordDeliveryArtifactInput {
  path: string;
  size: number;
  fsType: "file" | "directory" | "symlink";
}

export interface RecordDeliveryInput {
  hostId: string;
  userId: string;
  summary: string;
  artifacts: RecordDeliveryArtifactInput[];
  /** The live sandbox the files were delivered from — read once to copy bytes out. */
  sandbox: ISandbox;
  signal?: AbortSignal;
}

export interface DeliveryService {
  /** Persist a `complete` call: materialize file bytes, upsert artifact rows, append the event. */
  recordDelivery(input: RecordDeliveryInput): Promise<void>;
  listArtifacts(userId: string, hostId?: string): Promise<DeliveryArtifactListItem[]>;
  /** Delivery events for a host (per-delivery grouping + summaries in the panel). */
  listDeliveries(userId: string, hostId: string): Promise<Delivery[]>;
  /** Text preview for md / txt / code — binary types use `getArtifactBytes`. */
  getArtifactContent(userId: string, id: string): Promise<ArtifactContent>;
  /** Raw bytes for download / image preview, with the guessed media type + file name. */
  getArtifactBytes(userId: string, id: string): Promise<{ bytes: Buffer; mediaType: string | null; name: string }>;
}

export function createDeliveryService(repo: DeliveryRepository, fileStorage: FileStorage): DeliveryService {
  async function loadOwned(userId: string, id: string): Promise<DeliveryArtifact> {
    const art = await repo.getArtifact(id);
    if (!art || art.userId !== userId) throw AppError.notFound("Deliverable not found");
    if (!art.storageKey) throw AppError.notFound("Deliverable content not available");
    return art;
  }

  return {
    /**
     * Persist a `complete` call: materialize file bytes, upsert artifact rows, append the event.
     * Best-effort per file — the delivery already succeeded for the agent, so a materialize
     * failure is logged and skipped rather than thrown (aggregation must not break delivery).
     */
    async recordDelivery(input: RecordDeliveryInput): Promise<void> {
      const { hostId, userId, summary, artifacts, sandbox, signal } = input;
      const deliveredAt = Date.now();
      const deliveryId = crypto.randomUUID();
      const files = artifacts.filter((a) => a.fsType === "file");

      // Only files we actually materialize get an artifact row. Oversize / failed files are
      // skipped (not written with an empty storageKey) so nothing shows in the panel that then
      // 404s on open, and a re-delivery that fails leaves the prior materialized version intact
      // instead of orphaning its bytes. The delivery event is written last and only if ≥1 file
      // materialized, so we never persist an event whose paths[] has no backing artifacts.
      let recorded = 0;
      for (const a of files) {
        if (a.size > MAX_MATERIALIZE_BYTES) {
          log.warn("delivery.artifact.oversize", { hostId, path: a.path, size: a.size });
          continue;
        }
        try {
          // Reuse the existing row's id (⇒ same storage key ⇒ overwrite in place) on re-delivery.
          const existing = await repo.findArtifactByPath(hostId, a.path);
          const id = existing?.id ?? crypto.randomUUID();
          const mediaType = guessMediaType(a.path);

          // base64 read is portable across sandbox backends (node/daytona/e2b) and, unlike utf8,
          // does not corrupt binary artifacts. Node emits unwrapped base64; the big limit defends
          // against any backend that MIME-wraps it.
          const res = await sandbox.readFile({
            path: a.path,
            encoding: "base64",
            limit: Number.MAX_SAFE_INTEGER,
            signal,
          });
          const buffer = Buffer.from(res.content, "base64");
          const stored = await fileStorage.store(buffer, `${id}${extname(a.path)}`, {
            prefix: `deliveries/${hostId}`,
            mediaType: mediaType ?? undefined,
          });

          await repo.upsertArtifact({
            id,
            hostId,
            userId,
            path: a.path,
            storageKey: stored.path,
            storageType: stored.storageType,
            mediaType,
            size: a.size,
            lastDeliveryId: deliveryId,
            lastDeliveredAt: deliveredAt,
          });
          recorded++;
        } catch (err) {
          log.error("delivery.artifact.failed", { hostId, path: a.path, err }, "materialize failed");
        }
      }

      if (recorded === 0) {
        log.warn("delivery.recorded.empty", { hostId, userId, fileCount: files.length });
        return;
      }

      const delivery: Delivery = {
        id: deliveryId,
        hostId,
        userId,
        summary,
        paths: files.map((f) => f.path),
        deliveredAt,
      };
      await repo.insertDelivery(delivery);
      log.info("delivery.recorded", { hostId, userId, fileCount: files.length, recorded });
    },

    listArtifacts(userId: string, hostId?: string): Promise<DeliveryArtifactListItem[]> {
      return repo.listArtifacts(userId, hostId);
    },

    /** Delivery events for a host (per-delivery grouping + summaries in the panel). */
    listDeliveries(userId: string, hostId: string): Promise<Delivery[]> {
      return repo.listDeliveries(userId, hostId);
    },

    /** Text preview for md / txt / code — binary types use `getArtifactBytes` (download / image). */
    async getArtifactContent(userId: string, id: string): Promise<ArtifactContent> {
      const art = await loadOwned(userId, id);
      const buf = await fileStorage.read(art.storageKey);
      if (!buf) throw AppError.notFound("Deliverable content not available");
      const raw = buf.toString("utf8");
      const lines = raw.split("\n");
      const truncated = lines.length > PREVIEW_MAX_LINES;
      return {
        path: art.path,
        content: truncated ? lines.slice(0, PREVIEW_MAX_LINES).join("\n") : raw,
        truncated,
      };
    },

    /** Raw bytes for download / image preview, with the guessed media type + file name. */
    async getArtifactBytes(
      userId: string,
      id: string,
    ): Promise<{ bytes: Buffer; mediaType: string | null; name: string }> {
      const art = await loadOwned(userId, id);
      const bytes = await fileStorage.read(art.storageKey);
      if (!bytes) throw AppError.notFound("Deliverable content not available");
      return { bytes, mediaType: art.mediaType, name: basename(art.path) };
    },
  };
}
