/**
 * Deliverables — the aggregation layer over the agent's `complete` tool.
 *
 * A `complete` call is the ONLY structured "here is the finished output" signal in
 * the agent loop. These types promote it from a message part to a first-class,
 * queryable record so deliverables can be aggregated per-task (work panel) and
 * across all tasks (/deliverables page).
 *
 * Two grains:
 *   - `Delivery`         — one `complete` call: a summary + the set of paths shipped.
 *                          Append-only audit event.
 *   - `DeliveryArtifact` — one delivered file, keyed by (hostId, path). Re-delivering
 *                          the same path upserts this row in place ("keep only latest";
 *                          the materialized bytes overwrite the same storage key).
 *
 * `hostId` is the sandbox id, which is polymorphic — a task.id OR a chat_conversation.id
 * (mirrors `team.task_id`). No DB FK; integrity is enforced in the service layer.
 */

/** One `complete` call — an append-only delivery event. */
export interface Delivery {
  id: string;
  hostId: string;
  userId: string;
  summary: string;
  /** Workspace-absolute paths shipped in this event — immutable snapshot of the call. */
  paths: string[];
  /** Epoch ms. */
  deliveredAt: number;
}

/**
 * One delivered file — one row per (hostId, path), always the latest version.
 * Only regular files are materialized; directories/symlinks in a `complete` call
 * are not recorded as artifacts.
 */
export interface DeliveryArtifact {
  id: string;
  hostId: string;
  userId: string;
  /** Workspace-absolute path — the file's identity within its host. */
  path: string;
  /** FileStorage `path` returned by `store()`; passed back to `read()` to serve bytes. */
  storageKey: string;
  /** "r2" | "local" — provenance of the materialized bytes. */
  storageType: string;
  /** Guessed from extension at record time; used for download/preview content-type. */
  mediaType: string | null;
  size: number;
  /** The delivery event that last shipped this file. */
  lastDeliveryId: string;
  /** Epoch ms of the last delivery of this file. */
  lastDeliveredAt: number;
}

/**
 * Artifact enriched for list surfaces — carries the host's display title (LEFT JOIN on
 * the task table; null when the host is a chat conversation or the title is unset) and
 * the summary of the delivery that last shipped this file (LEFT JOIN on `delivery` via
 * `lastDeliveryId`). Both derived on read, never stored — they let the cross-task
 * /deliverables view group by task and show "what was delivered" without an N+1 fetch.
 */
export interface DeliveryArtifactListItem extends DeliveryArtifact {
  hostTitle: string | null;
  lastDeliverySummary: string | null;
}
