/** 可选持久 repository 支撑的 write-through snapshot cache。 */

import type { SnapshotRepository, SnapshotWrite } from "../compaction-repository";
import type { PartSnapshot, SnapshotEntry, SummarySnapshot } from "./snapshot-types";

export type {
  CompactionMethod,
  StepAddress,
  PartSnapshot,
  SummarySnapshot,
  AnchorSnapshot,
  SnapshotEntry,
} from "./snapshot-types";

export const SUMMARY_KEY_PREFIX = "summary:";

export const ANCHOR_KEY = "meta:anchor";

export function summaryKey(boundaryAddressKey: string): string {
  return `${SUMMARY_KEY_PREFIX}${boundaryAddressKey}`;
}

export interface SnapshotStore {
  /** Replay 前幂等加载持久状态。 */
  load(): Promise<void>;
  get(key: string): SnapshotEntry | undefined;
  parts(): ReadonlyMap<string, PartSnapshot>;
  latestSummary(): SummarySnapshot | undefined;
  put(key: string, entry: SnapshotEntry): Promise<void>;
  putMany(writes: SnapshotWrite[]): Promise<void>;
}

export interface SnapshotStoreOptions {
  taskId: string;
  repo?: SnapshotRepository;
}

export function createSnapshotStore(opts: SnapshotStoreOptions): SnapshotStore {
  const { taskId, repo } = opts;
  const cache = new Map<string, SnapshotEntry>();
  const partCache = new Map<string, PartSnapshot>();
  let latestSummaryCache: SummarySnapshot | undefined;
  let loaded = false;

  const cacheEntry = (key: string, entry: SnapshotEntry): void => {
    cache.set(key, entry);
    if (entry.kind === "part") partCache.set(key, entry);
    if (entry.kind === "summary" && (!latestSummaryCache || entry.seq > latestSummaryCache.seq)) {
      latestSummaryCache = entry;
    }
  };

  return {
    async load() {
      if (loaded || !repo) return;
      const rows = await repo.list(taskId);
      cache.clear();
      partCache.clear();
      latestSummaryCache = undefined;
      for (const { key, entry } of rows) cacheEntry(key, entry);
      loaded = true;
    },

    get(key) {
      return cache.get(key);
    },

    parts() {
      return partCache;
    },

    latestSummary() {
      return latestSummaryCache;
    },

    async put(key, entry) {
      if (repo) await repo.put(taskId, key, entry);
      cacheEntry(key, entry);
    },

    async putMany(writes) {
      if (writes.length === 0) return;
      if (repo) await repo.putMany(taskId, writes);
      for (const { key, entry } of writes) cacheEntry(key, entry);
    },
  };
}
