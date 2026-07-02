/**
 * L2 — the v3 snapshot store: ONE content-addressed store holding every reduction we apply.
 *
 * Confirmed model (see v3/DESIGN.md):
 *   - Unified store keyed by a string. Two entry kinds:
 *       `part:*`    — keyed by a part's `addressKey` (`t:*` / `c:*` / `p:*`): what a single part
 *                     was reduced to, with `method: "trim" | "llm" | "drop"`.
 *       `summary:*` — keyed by `summary:<coverage boundary addressKey>`: a generation of the
 *                     advancing summary (the last-resort floor), linked into an iterative chain.
 *   - EVERYTHING is stored, uniformly — trim (reproducible) and llm (not) and drop alike — for one
 *     code path + full traceability. This is a CONTENT cache, not a decision log: it answers
 *     "what did X become", never "what should we do" (decisions are re-derived from budget).
 *   - Read pattern is RESTORE-FIRST: `derive` calls `load()` once up-front, then applies all
 *     entries in Phase 1 before measuring budget (never a lazy per-part lookup in a budget loop).
 *
 * Durability seam: an optional `SnapshotRepository` backs the store. Absent (isolated paths /
 * tests / before wiring) → pure in-memory (does not survive resume, acceptable for those paths).
 * The PG / SQLite `SnapshotRepository` impls are wired at the composition root when v3 is enabled.
 */

import type { UIPart } from "./part-message";

/** How a part was reduced. All three are stored (uniform + traceable). */
export type CompactionMethod = "trim" | "llm" | "drop";

/** A stored reduction of ONE part, keyed by its `addressKey`. */
export interface PartSnapshot {
  kind: "part";
  /** How the reduction was produced — traceability + audit. */
  method: CompactionMethod;
  /** The reduced part (compacted form / pointer). Applied verbatim on restore. */
  part: UIPart;
  rawTokens: number;
  reducedTokens: number;
  /** Recovery pointer into offload storage (raw I/O), when the raw was offloaded. */
  offloadRef?: string;
}

/** One generation of the advancing summary, keyed by `summary:<coverage boundary addressKey>`. */
export interface SummarySnapshot {
  kind: "summary";
  /** The summary text covering the prefix through `coverage`. */
  content: string;
  /** `addressKey` of the last covered part — the coverage boundary (NOT an assistantId anchor). */
  coverage: string;
  /** Key of the previous generation (iterative chain), or null for the first. */
  prevKey: string | null;
  /** Monotonic generation sequence — highest = latest. */
  seq: number;
  reducedTokens: number;
}

/**
 * The task's cross-turn compaction CALIBRATION offset (message-token space) — the single fixed-key
 * runtime-metadata entry in the store. Persisted at the terminal step, seeded at the next turn's
 * preflight so it starts from a real-usage anchor instead of a cold full estimate (see
 * `compactor-state`). Not content-addressed; the store's `parts()`/`latestSummary()` projections
 * filter by `kind` and ignore it.
 */
export interface CalibrationSnapshot {
  kind: "calibration";
  /** `realMessageTokens − sentEstimate` as of the last observed step. Can be negative. */
  offset: number;
}

export type SnapshotEntry = PartSnapshot | SummarySnapshot | CalibrationSnapshot;

/** Prefix for summary-generation keys. Part keys use `addressKey` directly (`t:`/`c:`/`p:`). */
export const SUMMARY_KEY_PREFIX = "summary:";

/** Fixed store key for the cross-turn calibration offset (one per task). */
export const CALIBRATION_KEY = "meta:calibration";

/** Build the store key for a summary generation covering through `boundaryAddressKey`. */
export function summaryKey(boundaryAddressKey: string): string {
  return `${SUMMARY_KEY_PREFIX}${boundaryAddressKey}`;
}

/**
 * Durable backing for the snapshot store. Task-scoped, append/overwrite by key. The PG / SQLite
 * implementations (one unified table) are provided at the composition root; this interface is the
 * only thing the store depends on, so isolated paths can omit it (→ in-memory).
 */
export interface SnapshotRepository {
  /** All entries for a task — used to warm the store on `load()`. */
  list(taskId: string): Promise<Array<{ key: string; entry: SnapshotEntry }>>;
  /** Insert or overwrite one entry (monotonic escalation overwrites a part's prior form). */
  put(taskId: string, key: string, entry: SnapshotEntry): Promise<void>;
}

/** The store surface `derive` / the levers use. Reads are sync (warm cache); writes are async. */
export interface SnapshotStore {
  /** Warm the cache from the repo (no-op without a repo). Call once before Phase-1 restore. */
  load(): Promise<void>;
  /** Stored entry for a key, or undefined. */
  get(key: string): SnapshotEntry | undefined;
  /** All part snapshots, keyed by `addressKey` — for Phase-1 per-part restore. */
  parts(): ReadonlyMap<string, PartSnapshot>;
  /** The latest advancing-summary generation (highest `seq`), or undefined. */
  latestSummary(): SummarySnapshot | undefined;
  /** Store (or overwrite) an entry — persists through the repo + updates the warm cache. */
  put(key: string, entry: SnapshotEntry): Promise<void>;
}

export interface SnapshotStoreOptions {
  taskId: string;
  /** Durable backing. Omit for a pure in-memory store (isolated paths / tests). */
  repo?: SnapshotRepository;
}

/**
 * Create the snapshot store. A single `Map<string, SnapshotEntry>` write-through cache over the
 * optional repo (the repo is source of truth; the cache is disposable, re-warmed on `load()`).
 */
export function createSnapshotStore(opts: SnapshotStoreOptions): SnapshotStore {
  const { taskId, repo } = opts;
  const cache = new Map<string, SnapshotEntry>();
  let loaded = false; // load ONCE per store (= per turn/engine); write-through keeps the cache current

  return {
    async load() {
      // Idempotent: the store is the sole writer within a turn, so re-reading the repo on every
      // step's compact() is wasted I/O — warm once, then rely on the write-through cache.
      if (loaded || !repo) return; // in-memory: nothing to warm from
      const rows = await repo.list(taskId);
      cache.clear();
      for (const { key, entry } of rows) cache.set(key, entry);
      loaded = true;
    },

    get(key) {
      return cache.get(key);
    },

    parts() {
      const out = new Map<string, PartSnapshot>();
      for (const [key, entry] of cache) if (entry.kind === "part") out.set(key, entry);
      return out;
    },

    latestSummary() {
      let latest: SummarySnapshot | undefined;
      for (const entry of cache.values()) {
        if (entry.kind === "summary" && (latest === undefined || entry.seq > latest.seq)) latest = entry;
      }
      return latest;
    },

    async put(key, entry) {
      // Cache first (so a repo failure still leaves this run consistent), then persist.
      cache.set(key, entry);
      if (repo) await repo.put(taskId, key, entry);
    },
  };
}
