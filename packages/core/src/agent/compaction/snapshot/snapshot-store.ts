/**
 * 【store】快照存储(snapshot/)—— **一个**内容寻址的 store,存下我们套用的每一次削减。
 *
 * 确定模型(见 DESIGN.md):
 *   - 统一 store,按字符串 key。两种 entry:
 *       `part:*`    —— 按 part 的 `addressKey`(`t:*` / `c:*` / `e:*`)为键:某个 part 被削减成了什么,带 `method: "trim" | "llm" | "drop"`。
 *       `summary:*` —— 按 `summary:<coverage 边界 addressKey>` 为键:推进式 summary(兜底 floor)的一代,串成迭代链。
 *   - **一切都存**,统一处理 —— trim(可复现)、llm(不可复现)、drop 一视同仁 —— 为的是单一代码路径 + 完整可追溯。
 *     这是**内容**缓存,不是决策日志:它回答「X 变成了什么」,从不回答「我们该怎么做」(决策由预算实时重算)。
 *   - 读取模式是 REPLAY-FIRST:`compact` 起手调一次 `load()`,然后在 Phase 1 套用所有 entry,之后才度量预算
 *     (绝不在预算循环里做惰性 per-part 查表)。
 *
 * 持久化接缝:可选的 `SnapshotRepository` 给 store 做后端。缺省(隔离路径 / 测试 / 接线前)→ 纯内存(不跨 resume
 * 存活,对这些路径可接受)。PG / SQLite 的 `SnapshotRepository` 实现于 composition root 接线。
 */

import type { SnapshotRepository } from "../../../repositories/compaction-repository";
import type { PartSnapshot, SnapshotEntry, SummarySnapshot } from "./snapshot-types";

// 数据模型迁至 `./snapshot-types`(断开 store ↔ repository 的类型环);此处重导出,消费方仍可从 `snapshot-store` 取。
export type {
  CompactionMethod,
  StepAddress,
  PartSnapshot,
  SummarySnapshot,
  AnchorSnapshot,
  SnapshotEntry,
} from "./snapshot-types";

/** summary 代 key 的前缀。part key 直接用 `addressKey`(`t:` / `c:` / `e:`)。 */
export const SUMMARY_KEY_PREFIX = "summary:";

/** 跨 turn 真实锚(prevRealTokens)的固定 store key(每任务一个)。 */
export const ANCHOR_KEY = "meta:anchor";

/** 构造覆盖到 `boundaryAddressKey` 为止的 summary 代的 store key。 */
export function summaryKey(boundaryAddressKey: string): string {
  return `${SUMMARY_KEY_PREFIX}${boundaryAddressKey}`;
}

/**
 * 持久化后端 `SnapshotRepository` 迁至 `repositories/compaction-repository.ts`(与 `ToolCompactionRepository`
 * 同处);数据模型迁至 `./snapshot-types`。store 只依赖前者接口,隔离路径可省它(→ 内存)。
 */

/** `reduceToBudget` / reducer 用的 store 面。读同步(暖缓存),写异步。 */
export interface SnapshotStore {
  /** 从 repo 预热缓存(无 repo 时 no-op)。Phase-1 replay 前调一次。 */
  load(): Promise<void>;
  /** 某 key 的已存 entry,或 undefined。 */
  get(key: string): SnapshotEntry | undefined;
  /** 所有 part 快照,按 `addressKey` 为键 —— 供 Phase-1 per-part replay。 */
  parts(): ReadonlyMap<string, PartSnapshot>;
  /** 最新一代推进式 summary(`seq` 最高),或 undefined。 */
  latestSummary(): SummarySnapshot | undefined;
  /** 存(或覆盖)一个 entry —— 经 repo 持久化 + 更新暖缓存。 */
  put(key: string, entry: SnapshotEntry): Promise<void>;
}

export interface SnapshotStoreOptions {
  taskId: string;
  /** 持久化后端。省略 → 纯内存 store(隔离路径 / 测试)。 */
  repo?: SnapshotRepository;
}

/**
 * 创建快照 store。一个 `Map<string, SnapshotEntry>` write-through 缓存罩在可选 repo 上(repo 是真源;缓存可弃,
 * `load()` 时重新预热)。
 */
export function createSnapshotStore(opts: SnapshotStoreOptions): SnapshotStore {
  const { taskId, repo } = opts;
  const cache = new Map<string, SnapshotEntry>();
  let loaded = false; // 每个 store(= 每 turn/engine)只 load 一次;write-through 保持缓存最新

  return {
    async load() {
      // 幂等:turn 内 store 是唯一写者,故每步 compact() 都重读 repo 是浪费 I/O —— 预热一次,之后靠 write-through 缓存。
      if (loaded || !repo) return; // 内存态:没什么可预热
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
      // 先写缓存(即便 repo 失败,本次运行仍自洽),再持久化。
      cache.set(key, entry);
      if (repo) await repo.put(taskId, key, entry);
    },
  };
}
