/**
 * L3 — 压缩 reducer(**纯**的那些)+ replay 投影。
 *
 * 一个 reducer 削减一个 part,产出:调用方要存的 `SnapshotEntry`(按 part 的 `addressKey` 为键)+ 要套用的削减后 part。
 * 本文件放**无 deps / 无 LLM** 的 reducer,故纯、可完整测试:
 *
 *   - `drop`(R2)—— 免费、无损:把可寻址的 part 换成恢复指针占位符(`view_tool_call` / `view_turn`)。
 *     裸内容仍在不可变的 `task_message` 里。
 *   - `replay` —— `compact` 的 Phase-1(度量 / 门槛之前):套用推进式 summary(折叠其覆盖前缀)+ 换入每个已存的
 *     per-part 形态。对 `(parts, store)` 纯。**不是 reducer** —— 重放已决定的削减,不产生新削减。
 *
 * 推给 L4/L6(它们要 `CompactionDeps` —— 模型 + 工具 compactor —— 故这里不能纯):`shrink`(经工具的确定性
 * compactor 做 trim / 经 `ToolCompactor` 做 llm)与 `summarize`(经 summarize LLM mint 下一代 summary)。
 * 二者复用现成机制,落在 deps 穿入之处。
 */

import { getLogger } from "../../../logger";
import { estimateTokens } from "../utils/messages";
import { addressKey, type PartMessage, type UIPart } from "./part-message";
import type { SnapshotEntry, SnapshotStore, SummarySnapshot } from "./snapshot-store";

const log = getLogger("compaction-v3-reducers");

/** 一个 reducer 的产出:要套用的削减后 part + 要存的 entry(按 part address 为键)。 */
export interface Reduction {
  part: UIPart;
  snapshot: SnapshotEntry;
}

/**
 * 注入的 deps 耦合 reducer 契约。两者都要模型,故非纯、不在本文件**实现**;但契约定义在此 —— providers
 * (`tool-shrinker` / `summarizer`)与 consumer(`reduceToBudget`)都依赖 reducers,依赖方向不倒挂。
 */
export interface ReduceDeps {
  /**
   * `shrink` —— 把**一个 part**变小但**仍保留它**。刻意中性:不承诺"怎么变小" —— 底层是 trim(确定性截断)**或**
   * LLM gist,两种都算。三个 reducer 的语义区分:
   *   - `drop` —— **移除**该 part、换恢复指针(免费、可 `view_*` 找回)。
   *   - `shrink`        —— **保留**该 part、把它压小(费一次调用;经工具的 compactor,见 `tool-shrinker`)。
   *   - `summarize`—— **合并**一整段前缀成一份 summary(floor,多→一)。
   * 削不动(非静态 tool part / 无 compactor / 无产出)→ 返回 null,`reduceToBudget` 回落到 drop。
   */
  shrink(pm: PartMessage): Promise<Reduction | null>;
  /**
   * FLOOR —— 把已覆盖的前缀 summarize 成一个稠密 part。可选;仅 preflight 调用(要模型)。`covered` 头部已含
   * 上一代 summary part(replay 已折叠它),故 summarize 天然增量 —— 不需单独的 `prev`。
   */
  summarize?(covered: PartMessage[]): Promise<{ content: string; reducedTokens: number }>;
}

/**
 * R2 —— 把可寻址的 part drop 成恢复指针。免费 + 无损:裸内容在 `task_message` 里原封不动,经发出的提示可达。调用方
 * 把 snapshot 存到 part 的 `addressKey`、并换入 `result.part`。仅用于 `tool` / `content` part(`position` part
 * 从不被单独作目标);整轮 drop 是另一个 span reducer(已推迟)。
 */
export function drop(pm: PartMessage): Reduction {
  const recover =
    pm.address.by === "tool"
      ? `view_tool_call("${pm.address.toolCallId}")`
      : pm.turnId
        ? `view_turn("${pm.turnId}")`
        : "(in-flight — not yet recoverable)";
  const part = { type: "text", text: `[dropped from context to save space — recover with ${recover}]` } as UIPart;
  return {
    part,
    snapshot: {
      kind: "part",
      method: "drop",
      part,
      rawTokens: pm.tokens,
      reducedTokens: estimateTokens(part),
    },
  };
}

/**
 * Phase-1 REPLAY(纯):在裸 parts 上重建「上次进行到哪」。
 *   1. 若存在推进式 summary,把它的覆盖前缀折叠成一个 summary part。
 *   2. 按 `addressKey` 换入每个已存的 per-part 削减形态(trim / llm / drop)。
 * 无条件 —— 套回所有已存形态总是安全的(压缩是单调的)。仅在此之后 `compact` 才过门槛 / `reduceToBudget` 才度量
 * 预算。合成的 summary part + 未入库的 part 原样通过。
 */
export function replay(parts: PartMessage[], store: SnapshotStore): PartMessage[] {
  const summary = store.latestSummary();
  const collapsed = summary ? applySummary(parts, summary) : parts;
  return collapsed.map((pm) => {
    const snap = store.get(addressKey(pm.address));
    if (snap?.kind === "part") return { ...pm, part: snap.part, tokens: snap.reducedTokens };
    return pm;
  });
}

/**
 * 把 `parts[0...boundary]` 换成一个 summary part,`boundary` 是 `addressKey` 等于 `summary.coverage` 的那个 part。
 * 若找不到边界(不该发生 —— summary 在 preflight 于稳定裸源上 mint / 套用),防御性跳过。
 */
function applySummary(parts: PartMessage[], summary: SummarySnapshot): PartMessage[] {
  const idx = parts.findIndex((pm) => addressKey(pm.address) === summary.coverage);
  if (idx < 0) {
    // coverage 边界在本轮裸 parts 里找不到(content-hash 非单射、源变动 / HITL 裁剪等)。防御性跳过 —— 但这会
    // **静默**丢弃已累积的 summary、并让它本该折叠的裸前缀原样回到上下文(尺寸大幅回升),故记一条 warn 让它可见。
    log.warn("compaction.v3_summary_coverage_miss", { coverage: summary.coverage, seq: summary.seq });
    return parts;
  }
  return [makeSummaryPart(summary.content, summary.reducedTokens), ...parts.slice(idx + 1)];
}

/**
 * 渲染后 summary 前置的 `## Task Context` 框定头 —— 与 v1(`renderRollingSummary`)**同一套**最小框定:它把该块
 * 标记为已压缩的历史 / 背景,而非最新指令;而真正的「回应最新消息」线索是结构性的(当前用户轮位于尾部,在此头块
 * 之后)。项目**故意不**用 Hermes 式的重型交接框定(END 标记 / “latest WINS”)—— 与 v1 对齐,不跟 Hermes。已存的
 * summary 内容保持无头(如 v1 的 `payload.summary`);头是**渲染期**的事,在此加上、并在折叠上一代 summary 时剥回
 * (见 summarizer)。
 */
export const TASK_CONTEXT_HEADER = "## Task Context";

/** `## Task Context\n\n` 头的固定 token 开销 —— 常量,模块加载时估一次,不在每次 makeSummaryPart 里重估。 */
const HEADER_TOKENS = estimateTokens({ type: "text", text: `${TASK_CONTEXT_HEADER}\n\n` } as UIPart);

/**
 * 代表覆盖前缀的合成头 part。恒位置寻址在头部(从不作 store key),role 为 `user`(压缩历史 = 上下文,非宪法 ——
 * 合 `feedback_compaction_prefix_role`)。由 `replay`(套用已存 summary)与 floor(`reduceToBudget` 里的
 * `summarize`)共用。`tokens` 是 summarizer 对 `content` 的估算;加上小小的头开销,使预算度量保持诚实。
 */
export function makeSummaryPart(content: string, tokens: number): PartMessage {
  const text = `${TASK_CONTEXT_HEADER}\n\n${content}`;
  return {
    address: { by: "position", at: "0:0" },
    role: "user",
    turnId: null,
    tokens: tokens + HEADER_TOKENS,
    part: { type: "text", text } as UIPart,
  };
}
