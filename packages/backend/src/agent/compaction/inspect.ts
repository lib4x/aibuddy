/**
 * 压缩**只读检视** —— 给 admin 观测页重建「压缩前 vs 压缩后」两种视图,判断压缩效果。
 *
 * 复用引擎的 replay 原语,**不调 LLM、不写库**:
 *   - 裸视图(压缩前) = `toPartMessages(toModelMessages(asUIMessages(messages)))`,不套 store。
 *   - 压缩视图(压缩后) = 在裸 parts 上 `replay(store)` —— 套回已存的 summary + 各 part 削减态。
 * 对已完成 turn 字节级忠实(所有削减都已入库)。**逐轮**检视:admin service 按快照 `origin`(StepAddress)把快照
 * 归到"压缩轮次",选某轮 → 只 replay 该轮及更早的快照,并把恰好本轮 mint 的 key 作为 `newKeys` 传入高亮。per-part
 * 「多次降级」历史在 upsert 下会塌成最终态(见 task_compaction_snapshot 的 onConflictDoUpdate),故中间轮略偏保守
 * —— summary 代际(不同 key)始终精确。
 *
 * 这是纯读侧:输入是已经从 task_message 取出的 `AppMessage[]` 与已存快照行,输出是可直接渲染的标注结构。
 */

import { isToolUIPart } from "ai";

import { asUIMessages, type AppMessage, type CompactionEval } from "@zapvol/common";

import { addressKey, toPartMessages, type PartMessage, type UIPart } from "./part-message";
import { replay } from "./reducers";
import { createSnapshotStore, type CompactionMethod, type SnapshotEntry, type SummarySnapshot } from "./snapshot-store";
import { toModelMessages } from "./utils/messages";

/** 一个 part 在压缩后的去向。`kept` = 原样;其余对应 store 里的削减手段;`folded` = 被 summary 前缀吞入。 */
export type CompactionPartState = "kept" | "trimmed" | "llm" | "dropped" | "folded";

/** 检视里的**一个 part**:裸态 + 压缩后去向,足够渲染一行 before/after diff。 */
export interface CompactionInspectPart {
  /** 内容寻址 key(`t:*` / `c:*` / `e:*`)—— 稳定身份。 */
  key: string;
  by: "tool" | "content" | "ephemeral";
  role: "user" | "assistant";
  /** SDK part 类型(text / reasoning / tool-* / …)。 */
  type: string;
  toolName: string | null;
  /** 裸内容(diff 左栏,来自 task_message,永远在)。 */
  rawText: string;
  rawTokens: number;
  state: CompactionPartState;
  /** 压缩后内容(diff 右栏):trimmed/llm 是削减态,dropped 是占位指针,kept 同裸,folded 时为空(见 taskContext)。 */
  compactedText: string;
  compactedTokens: number;
  /** drop 卸载后的裸 I/O 恢复指针(仅 dropped 且有卸载时)。 */
  offloadRef: string | null;
  /**
   * 这个 part 的削减是否**恰好落在当前选中那一轮压缩**(即其快照 key ∈ 传入的 `newKeys`)。UI 据此高亮"本轮新改的",
   * 与"上一轮已改的"区分开 —— 这正是"逐轮看压缩变化"的核心信号。选中 latest / 无 `newKeys` 时恒为 false。
   * folded 的 part 恒 false(其"本轮"信号由 taskContext 的代际承载,不落在单个 part 上)。
   */
  changedThisRound: boolean;
  /** 已落库的压缩评测(admin 评过并存回快照);未评过为 null。仅 trim/llm/drop 可能有。 */
  eval: CompactionEval | null;
}

/** 一代推进式 summary(Task Context)。 */
export interface CompactionSummaryGen {
  seq: number;
  coverage: string;
  content: string;
  reducedTokens: number;
}

/** 按 tool 汇总的输出压缩(侧栏用)。 */
export interface CompactionToolReduction {
  toolCallId: string;
  toolName: string | null;
  rawTokens: number;
  compactedTokens: number;
  method: CompactionMethod;
}

export interface CompactionInspection {
  /** 每种去向的 part 计数。 */
  reductions: Record<CompactionPartState, number>;
  metrics: {
    rawTokens: number;
    compactedTokens: number;
    savedTokens: number;
    /** 0–100 整数百分比;rawTokens 为 0 时为 0。 */
    savedPct: number;
  };
  /** 当前最新一代 summary(压缩后前缀折叠成的 Task Context),无则 null。 */
  taskContext: CompactionSummaryGen | null;
  /** summary 迭代链,seq 降序(最新在前;含当前代)。 */
  summaryChain: CompactionSummaryGen[];
  /** 每个裸 part 的标注(顺序 = 对话顺序)。`state === "folded"` 的即被 taskContext 吞入的源 part。 */
  parts: CompactionInspectPart[];
  /** 按 tool 汇总的压缩明细。 */
  toolReductions: CompactionToolReduction[];
}

const PREVIEW_MAX = 4000;

/** 从一个 SDK part 抽出可读文本(diff 两栏与预览共用)。纯投影,不重解释内容。也供 evaluate.ts 复用。 */
export function textOf(part: UIPart): string {
  if (part.type === "text" || part.type === "reasoning") {
    const t = (part as { text?: unknown }).text;
    return typeof t === "string" ? t : "";
  }
  if (isToolUIPart(part)) {
    const p = part as { input?: unknown; output?: unknown };
    const bits: string[] = [];
    if (p.input !== undefined) bits.push(`input: ${safeJson(p.input)}`);
    if (p.output !== undefined) bits.push(`output: ${safeJson(p.output)}`);
    return bits.join("\n\n");
  }
  return `[${part.type}]`;
}

function safeJson(value: unknown): string {
  try {
    return typeof value === "string" ? value : JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
}

/** `tool-<name>` → `<name>`;动态工具 part 读 `toolName`;非工具 part → null。也供 evaluate.ts 复用。 */
export function toolNameOf(part: UIPart): string | null {
  if (!isToolUIPart(part)) return null;
  if (part.type === "dynamic-tool") {
    const n = (part as { toolName?: unknown }).toolName;
    return typeof n === "string" ? n : null;
  }
  return part.type.startsWith("tool-") ? part.type.slice("tool-".length) : null;
}

/** 截断长文本,保留可判断性(超长在末尾标注)。 */
function preview(text: string): string {
  if (text.length <= PREVIEW_MAX) return text;
  return `${text.slice(0, PREVIEW_MAX)}\n…[truncated ${text.length - PREVIEW_MAX} chars]`;
}

const tokensOf = (parts: readonly PartMessage[]): number => parts.reduce((sum, pm) => sum + pm.tokens, 0);

/**
 * 从持久消息重建**裸** partMessages(压缩前、完整对话顺序)—— 与运行时 preflight 同源:
 * asUIMessages → toModelMessages → toPartMessages。inspect(压缩前视图)与 evaluate(judge 读原文)共用这**一条**
 * 装配管线,避免两处各写一份、日后漂移导致 judge 评的 part 与检视展示的 part 不是同一个。
 */
export async function buildRawParts(messages: AppMessage[]): Promise<PartMessage[]> {
  return toPartMessages(await toModelMessages(asUIMessages(messages)));
}

export interface InspectCompactionOptions {
  messages: AppMessage[];
  /** 要套用的快照(已由 admin service 按 StepAddress 过滤好;检视只负责 replay 它们)。 */
  snapshots: Array<{ key: string; entry: SnapshotEntry }>;
  /**
   * 恰好落在**当前选中那一轮压缩**的快照 key 集合(由 admin service 按 StepAddress 精确到该轮算好)。命中的 part
   * 标 `changedThisRound = true`,供 UI 高亮"本轮新改"。省略 / 空集(latest 或无轮)→ 全部 false。裸 parts **不**因此
   * 截断:视图始终是完整对话顺序的全部消息,轮次只影响"套哪些快照 + 高亮哪些",不影响可见性。
   */
  newKeys?: ReadonlySet<string>;
  /**
   * 已落库的压缩评测,按 part `addressKey` 索引(存在 `task_compaction_snapshot.eval` 独立列、与内容 entry 解耦,
   * 由 admin service 读出后传入)。命中的 part 顺出 `eval`,让评过的 part 打开即显示存档判词。
   */
  evalByKey?: ReadonlyMap<string, CompactionEval>;
}

/**
 * 重建压缩的检视视图。纯只读:构造一个只装给定快照的内存 store,在裸 parts 上 replay,再逐 part 比对裸态与
 * replay 后的去向。不触发 shrink/summarize(那些才写 store / 调 LLM),故绝不产生副作用。
 */
export async function inspectCompaction(opts: InspectCompactionOptions): Promise<CompactionInspection> {
  const { messages, snapshots, newKeys, evalByKey } = opts;

  // 裸 parts(压缩前)—— 始终全量按对话顺序,不按轮次截断(轮次只决定套哪些快照 + 高亮哪些,见 newKeys)。
  const rawParts = await buildRawParts(messages);

  // 用给定快照构一个只读内存 store(临时 repo 回放这些行 → load 预热缓存)。
  const store = createSnapshotStore({
    taskId: "inspect",
    repo: {
      list: async () => snapshots.map((s) => ({ key: s.key, entry: s.entry })),
      put: async () => {}, // 只读:检视从不写回
    },
  });
  await store.load();

  // 压缩后 = 在裸 parts 上 replay(套回 summary 折叠 + 各 part 削减态)。
  const replayedParts = replay(rawParts, store);

  const summary = store.latestSummary();
  const coverageIdx = summary ? rawParts.findIndex((pm) => addressKey(pm.address) === summary.coverage) : -1;

  // replay 后各 part 的最终形态,按 key 索引(folded 的 part 已不在 replayedParts 里)。
  const replayedByKey = new Map<string, PartMessage>();
  for (const pm of replayedParts) replayedByKey.set(addressKey(pm.address), pm);

  const reductions: Record<CompactionPartState, number> = { kept: 0, trimmed: 0, llm: 0, dropped: 0, folded: 0 };
  const toolReductions: CompactionToolReduction[] = [];
  const parts: CompactionInspectPart[] = [];

  for (let i = 0; i < rawParts.length; i++) {
    const pm = rawParts[i];
    // step-start is an internal SDK turn marker with no content — noise in the transcript, skip it.
    if (pm.part.type === "step-start") continue;
    const key = addressKey(pm.address);
    const rawText = textOf(pm.part);
    const toolName = toolNameOf(pm.part);

    let state: CompactionPartState;
    let compactedText = rawText;
    let compactedTokens = pm.tokens;
    let offloadRef: string | null = null;

    const snap = store.get(key);
    if (coverageIdx >= 0 && i <= coverageIdx) {
      // 被最新 summary 覆盖 → 折进 Task Context。
      state = "folded";
      compactedText = "";
      compactedTokens = 0;
    } else if (snap?.kind === "part") {
      state = snap.method === "trim" ? "trimmed" : snap.method === "llm" ? "llm" : "dropped";
      compactedText = textOf(snap.part);
      compactedTokens = snap.reducedTokens;
      offloadRef = snap.offloadRef ?? null;
      if (pm.address.by === "tool") {
        toolReductions.push({
          toolCallId: pm.address.toolCallId,
          toolName,
          rawTokens: snap.rawTokens,
          compactedTokens: snap.reducedTokens,
          method: snap.method,
        });
      }
    } else {
      // 未入库:用 replay 后形态(通常同裸;summary 头部合成 part 不在裸集里,不会命中这里)。
      const rp = replayedByKey.get(key);
      state = "kept";
      compactedTokens = rp?.tokens ?? pm.tokens;
    }

    reductions[state] += 1;
    parts.push({
      key,
      by: pm.address.by,
      role: pm.role,
      type: pm.part.type,
      toolName,
      rawText: preview(rawText),
      rawTokens: pm.tokens,
      state,
      compactedText: preview(compactedText),
      compactedTokens,
      offloadRef,
      // 命中本轮 mint 的快照 key → "本轮新改"。folded 走 summary key,不落单个 part,故这里天然只标 trim/llm/drop。
      changedThisRound: (newKeys?.has(key) ?? false) && state !== "folded",
      // 已落库的评测(独立列,按 key 传入;未评过为 null)。
      eval: evalByKey?.get(key) ?? null,
    });
  }

  const rawTokens = tokensOf(rawParts);
  const compactedTokens = tokensOf(replayedParts);
  const savedTokens = Math.max(0, rawTokens - compactedTokens);

  return {
    reductions,
    metrics: {
      rawTokens,
      compactedTokens,
      savedTokens,
      savedPct: rawTokens > 0 ? Math.round((savedTokens / rawTokens) * 100) : 0,
    },
    taskContext: summary ? toSummaryGen(summary) : null,
    summaryChain: collectSummaryChain(snapshots),
    parts,
    toolReductions,
  };
}

function toSummaryGen(s: SummarySnapshot): CompactionSummaryGen {
  return { seq: s.seq, coverage: s.coverage, content: s.content, reducedTokens: s.reducedTokens };
}

/** 从快照集里收集所有 summary 代,按 seq 降序(最新在前)。 */
function collectSummaryChain(snapshots: Array<{ entry: SnapshotEntry }>): CompactionSummaryGen[] {
  const gens: CompactionSummaryGen[] = [];
  for (const { entry } of snapshots) if (entry.kind === "summary") gens.push(toSummaryGen(entry));
  gens.sort((a, b) => b.seq - a.seq);
  return gens;
}
