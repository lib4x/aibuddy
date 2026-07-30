/**
 * 【store】快照数据模型 —— 内容寻址账本里「一次削减 / 一代 summary / 跨 turn 锚」分别长什么样。
 *
 * 为什么单独一个文件、不并进 `types.ts`:这套类型被两侧共同依赖 —— 数据访问契约 `SnapshotRepository`
 * (`repositories/compaction-repository.ts`)与运行时 store `createSnapshotStore`(`./snapshot-store.ts`)。
 * 而 `types.ts` 自身要 import `compaction-repository`(为了 `CompactionRepos`),若把数据模型塞进 `types.ts`,
 * 就变成 `compaction-repository → types.ts → compaction-repository` 的环。所以数据模型必须落在一个**谁都能单向
 * import、且不回指任何一方的叶子模块**里。本文件即该叶子:只依赖 `ai`,不 import 本仓任何模块。
 */

import type { DynamicToolUIPart, ToolUIPart, UIMessage } from "ai";

/**
 * 一个 UI part 的形态。结构等同 `part-message.ts` 的 `UIPart`(同由 `ai` SDK 推导),此处就地重推以保持本模块
 * 无本仓依赖(叶子);两者结构一致,可自由互相赋值。
 */
type UIPart = UIMessage["parts"][number] | ToolUIPart | DynamicToolUIPart;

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
 * preflight 种入,使其从上轮真实锚起步(+ 只估新用户输入)而非冷启整体估算(见 `compaction-state`)。只存
 * `prevRealTokens` 一个数;char→real 校准由 `compact` 当场算,无需持久 char 侧。非内容寻址;store 的 `parts()` /
 * `latestSummary()` 投影按 `kind` 过滤、忽略它。
 */
export interface AnchorSnapshot {
  kind: "anchor";
  /** 上一 turn 末实测的整份 prompt token 数(totalTokens,含 overhead 与 output)。 */
  prevRealTokens: number;
}

export type SnapshotEntry = PartSnapshot | SummarySnapshot | AnchorSnapshot;
