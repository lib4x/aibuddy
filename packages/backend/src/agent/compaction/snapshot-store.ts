/**
 * L2 — 快照 store:**一个**内容寻址的 store,存下我们套用的每一次削减。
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

import type { UIPart } from "./part-message";

/** 一个 part 是怎么被削减的。三者都存(统一 + 可追溯)。 */
export type CompactionMethod = "trim" | "llm" | "drop";

/**
 * 步坐标 —— 这条快照产生在 (轮 × 步) 空间里的**哪个点**:`assistantId` = 本轮 assistant 消息 id(与
 * `task_step_info.messageId` 同源),`stepIndex` = 轮内步序(与 `task_step_info.stepIndex` 同源,每轮从 0 重置)。
 * 二元组全局可排序(turn 顺序由消息 sequenceNumber 定,轮内由 stepIndex 定),让 admin「运行时上下文」按 step 精确
 * 对齐快照,**无需**跨表比墙钟时间(见 [[project_step_startedat_tz_skew]] / [[project_compaction_context_tab]])。
 * 可选:仅当引擎拿得到 assistantId 时才盖坐标(隔离路径 / 旧行没有 → 读侧过滤掉)。升级覆盖(upsert)只留最后一次
 * 的坐标,属既有 escalation 限制。
 */
export interface StepAddress {
  assistantId: string;
  stepIndex: number;
}

/** **一个** part 的已存削减形态,按其 `addressKey` 为键。 */
export interface PartSnapshot {
  kind: "part";
  /** 削减是怎么产生的 —— 可追溯 + 审计。 */
  method: CompactionMethod;
  /** 削减后的 part(压缩形态 / 指针)。replay 时原样套用。 */
  part: UIPart;
  rawTokens: number;
  reducedTokens: number;
  /** 裸内容被 offload 后,指向 offload 存储的恢复指针(裸 I/O)。 */
  offloadRef?: string;
  /** 这次削减产生的步坐标(供 admin 逐步对齐;引擎无 assistantId 时省略)。 */
  origin?: StepAddress;
}

/** 推进式 summary 的一代,按 `summary:<coverage 边界 addressKey>` 为键。 */
export interface SummarySnapshot {
  kind: "summary";
  /** 覆盖到 `coverage` 为止那段前缀的 summary 文本。 */
  content: string;
  /** 最后一个被覆盖 part 的 `addressKey` —— 覆盖边界(**不是** assistantId 锚)。 */
  coverage: string;
  /** 上一代的 key(迭代链);首代为 null。 */
  prevKey: string | null;
  /** 单调的代序 —— 最高 = 最新。 */
  seq: number;
  reducedTokens: number;
  /** 这代 summary mint 的步坐标(供 admin 逐步对齐;引擎无 assistantId 时省略)。 */
  origin?: StepAddress;
}

/**
 * 该任务的跨 turn 压缩**真实锚** —— store 里唯一固定 key 的运行时元数据 entry。在终步持久化,下一 turn 的
 * preflight 种入,使其从上轮真实锚起步(+ 只估新用户输入)而非冷启整体估算(见 `compactor-state`)。只存
 * `prevRealTokens` 一个数;char→real 校准由 `compact` 当场算,无需持久 char 侧。非内容寻址;store 的 `parts()` /
 * `latestSummary()` 投影按 `kind` 过滤、忽略它。
 */
export interface AnchorSnapshot {
  kind: "anchor";
  /** 上一 turn 末实测的整份 prompt token 数(totalTokens,含 overhead 与 output)。 */
  prevRealTokens: number;
}

export type SnapshotEntry = PartSnapshot | SummarySnapshot | AnchorSnapshot;

/** summary 代 key 的前缀。part key 直接用 `addressKey`(`t:` / `c:` / `e:`)。 */
export const SUMMARY_KEY_PREFIX = "summary:";

/** 跨 turn 真实锚(prevRealTokens)的固定 store key(每任务一个)。 */
export const ANCHOR_KEY = "meta:anchor";

/** 构造覆盖到 `boundaryAddressKey` 为止的 summary 代的 store key。 */
export function summaryKey(boundaryAddressKey: string): string {
  return `${SUMMARY_KEY_PREFIX}${boundaryAddressKey}`;
}

/**
 * 快照 store 的持久化后端。任务作用域,按 key append / overwrite。PG / SQLite 实现(一张统一表)在 composition
 * root 提供;store 只依赖这个接口,故隔离路径可省它(→ 内存)。
 */
export interface SnapshotRepository {
  /** 某任务的全部 entry —— 用于 `load()` 时预热 store。 */
  list(taskId: string): Promise<Array<{ key: string; entry: SnapshotEntry }>>;
  /** 插入或覆盖一个 entry(单调升级会覆盖某 part 的旧形态)。 */
  put(taskId: string, key: string, entry: SnapshotEntry): Promise<void>;
}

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
