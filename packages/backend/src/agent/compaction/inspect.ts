/**
 * 压缩**只读检视** —— 给 admin 观测页重建「压缩前 vs 压缩后」两种视图,判断压缩效果。
 *
 * 复用引擎的 replay 原语,**不调 LLM、不写库**:
 *   - 裸视图(压缩前) = `toPartMessages(toModelMessages(asUIMessages(messages)))`,不套 store。
 *   - 压缩视图(压缩后) = 在裸 parts 上 `replay(store)` —— 套回已存的 summary + 各 part 削减态。
 * 对已完成 turn 字节级忠实(所有削减都已入库)。**逐 pass**检视:admin service 按快照 `origin`(StepAddress)把快照归到
 * "压缩 pass",选某 pass → replay 该 pass 及更早的**全部**快照(ord ≤ step),并把这些 key 作为**累计** `newKeys` 传入高亮 ——
 * 早先几个 pass 的削减在看后一个 pass 时保持 active(第2次 = 第1次 + 第2次)。**每个 pass 都忠实可重建**:reduce 对一个
 * part 只压一次(`compact` 的 `sweep` 里唯 `existing === undefined` 才 `shrink`;已压过直接跳过,不重压、无 trim→drop 升级),
 * 故 part 快照 `origin` 写一次即稳定;后续 pass 只压新增长,已压部分靠 `replay` 还原。summary 代际(不同 key)各自带 origin。
 * 因此选任一 pass 都精确对应"该 pass 跑完时的真实压缩态"——**不存在 upsert 塌缩**(一个 key 至多被 put 一次)。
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
  /** 压缩后内容(diff 右栏):trimmed/llm 是削减态,dropped 是空壳标记(真清理),kept 同裸,folded 时为空(见 taskContext)。 */
  compactedText: string;
  compactedTokens: number;
  /** trim/llm 卸载的裸 I/O 恢复指针(经 view_tool_call);drop 是真清理、不卸载 → 恒 null。 */
  offloadRef: string | null;
  /**
   * 截至**当前所选压缩 pass**(含之前),这个 part 的削减/折叠是否生效(active)——**累计**口径:选中某 pass ⇒ 截至该
   * pass 的所有削减都算 active,不只该 pass 自己的增量(第2次 = 第1次 + 第2次)。故名 `through`(到……为止、含),
   * 而非单次 delta。选中 latest / 无 `newKeys` 时恒为 false(纯概览)。trim/llm/drop 看快照 key ∈ 累计 `newKeys`;
   * folded 无独立快照,凡已折进 Task Context 且已选任一 pass 即 active。
   */
  activeThroughPass: boolean;
  /** 已落库的压缩评测(admin 评过并存回快照);未评过为 null。仅 trim/llm/drop 可能有。 */
  eval: CompactionEval | null;
}

/** 一代推进式 summary(Task Context)。 */
export interface CompactionSummaryGen {
  /** 快照 store key(`summary:<coverage>`)—— 这代 summary 的稳定身份,也是「评测」的目标 key(与 part 的 `key` 对称)。 */
  key: string;
  seq: number;
  coverage: string;
  content: string;
  reducedTokens: number;
  /** 已落库的压缩评测(admin 评过这次折叠:被折源 parts → summary,存回快照);未评过为 null。与 part 的 `eval` 对称。 */
  eval: CompactionEval | null;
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
   * 截至**当前选中压缩 pass**(含之前)的**累计**快照 key 集合(由 admin service 按 StepAddress 算好)。命中的 part
   * 标 `activeThroughPass = true`,供 UI 高亮。省略 / 空集(latest 或无 pass)→ 全部 false。裸 parts **不**因此
   * 截断:视图始终是完整对话顺序的全部消息,pass 只影响"套哪些快照 + 高亮哪些",不影响可见性。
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
  // summary 代际(含 eval)从传入快照直接组链;最新代(seq 最高 = 链首)即当前 Task Context —— 与 store.latestSummary() 同一条。
  const summaryChain = collectSummaryChain(snapshots, evalByKey);

  // 是否"有 pass 在选"(累计口径):非空 newKeys ⇒ 已选 pass。folded 无独立 part 快照,其 active 与否只能靠
  // 这个判断 —— 凡被折进 Task Context 的 part,只要选中了任一 pass 就一并算 active(截至该 pass 它们已被折叠、正在生效)。
  const passSelected = newKeys != null;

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
      // "截至所选 pass 生效(active)"——累计:选中某 pass ⇒ 截至该 pass 的所有削减都 active。trim/llm/drop 其 key ∈
      // 累计 newKeys;folded 无独立快照,凡已折进 Task Context 且已选任一 pass 即 active。选 latest(无 newKeys)时全 false。
      activeThroughPass: state === "folded" ? passSelected : (newKeys?.has(key) ?? false),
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
    taskContext: summaryChain[0] ?? null,
    summaryChain,
    parts,
    toolReductions,
  };
}

function toSummaryGen(key: string, s: SummarySnapshot, evalVerdict: CompactionEval | null): CompactionSummaryGen {
  return {
    key,
    seq: s.seq,
    coverage: s.coverage,
    content: s.content,
    reducedTokens: s.reducedTokens,
    eval: evalVerdict,
  };
}

/** 从快照集里收集所有 summary 代,按 seq 降序(最新在前);顺带把每代已落库的评测按其 key 挂上。 */
function collectSummaryChain(
  snapshots: Array<{ key: string; entry: SnapshotEntry }>,
  evalByKey?: ReadonlyMap<string, CompactionEval>,
): CompactionSummaryGen[] {
  const gens: CompactionSummaryGen[] = [];
  for (const { key, entry } of snapshots)
    if (entry.kind === "summary") gens.push(toSummaryGen(key, entry, evalByKey?.get(key) ?? null));
  gens.sort((a, b) => b.seq - a.seq);
  return gens;
}
