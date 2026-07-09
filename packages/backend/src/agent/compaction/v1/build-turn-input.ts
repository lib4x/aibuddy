/**
 * Rolling summary 前缀构建器 —— `turn` engine 的 turn 起手读路径（目录 `v1/` 是历史代号；
 * 此处 "rolling summary" 指摘要机制，不是 engine 种类）。产出：
 *
 *   [user: Task Context —— 渲染后的 rolling summary]
 *   [raw window —— rolling anchor 之后每个已完成 turn，逐字保留]
 *   [tail —— 当前 user 消息 + 任何在途消息]
 *
 * 截至 rolling anchor 为止的全部内容由 Task Context 块表示；raw window 是逐字保留的近期
 * turn。近因保护逻辑在此处（读路径），不在摘要写入：写入是 eager 的（每个 turn 摘要自身，
 * anchor=自身），因此 `pickReadAnchor` 刻意选取一个向前 `keepRawTurns` 个 turn 的 summary
 * 作为 anchor，使最近的 turn 保持 raw —— 无重复。同一"滞后选取"也吸收异步摘要延迟（若目标
 * 生成尚未提交，则退用较旧的一个，raw window 随之加宽）。
 * 更旧的 raw 可经 `view_turn(assistantId)` / `view_tool_call(toolCallId)` 取回。
 *
 * 返回组装好的 `ModelMessage[]`。
 */

import type { ModelMessage } from "ai";

import { asUIMessages, type RollingSummary, type AppMessage } from "@zapvol/common";

import { getLogger } from "../../../logger";
import type { CompactionRepository } from "../../../repositories/compaction-repository";
import { markTaskContextAnchor } from "../../model";
import type { BudgetPolicy } from "../budget";
import { RAW_WINDOW_BUDGET_RATIO, RAW_WINDOW_KEEP_TURNS, TAIL_OFFLOAD_RATIO } from "../config";
import type { CompactionDeps } from "../types";
import { sliceRawWindow, toModelMessages } from "../utils/messages";
import { renderRollingSummary } from "./format-context";
import { offloadHugeUserTexts } from "./offload-user-input";
import { pickReadAnchor } from "./read-window";

const log = getLogger("compaction-v1");

// `compactionRepo` 直接注入（rolling summary 存储）；隔离路径上为 undefined → 仅 raw。
export async function buildTurnInput(
  messages: AppMessage[],
  deps: CompactionDeps,
  compactionRepo: CompactionRepository | undefined,
  policy: BudgetPolicy,
): Promise<ModelMessage[]> {
  // ─── 1. 选取滞后的读 anchor → 载入该 summary → Task Context ─
  // Rolling 是增强层 —— 只有 main agent 才接线 compactionRepo（经 composition root）。
  // 隔离路径（subagent / chat / benchmark / 单元测试）在没有它的情况下运行，仍须得到一个
  // 有效前缀 —— 仅 raw window + tail，无 Task Context。优雅降级；切勿抛出 —— subagent 合理地
  // 没有 rolling summary，也不应继承父任务的 history。
  //
  // anchor 的选取要让最近的 turn 保持 raw，即便其生成可能已被摘要（eager 写入）：至少
  // `keepRawTurns`（floor），并按需增长以容纳 `rawBudget` 个 token，使若干小 turn 保持
  // raw（Σ 变动更少 → 边界 cache miss 更罕见）。anchor 为 `null`（全部已完成 turn 都容得下
  // raw / turn 太少）→ 无 summary，全 raw。
  //
  // 此处无 sticky hysteresis（与 segmented 读路径不同）：rolling 的 Task Context 是单条有界
  // Σ 行，故持锚只会稳定住小小的 ② breakpoint —— 一个边际的 cross-turn cache 收益，其回报
  // 抵不过常驻机制的成本，且未经验证。segmented 用 hysteresis 是因为其 Task Context 是一个
  // 大而增长的组装块，anchor 稳定性是结构性的，不只是 cache 优化。保留单 budget anchor
  // （也是与 segmented 高水位做对等比较的既定基线）。
  let anchorTurnId: string | null = null;
  let rolling: RollingSummary | null = null;
  if (compactionRepo) {
    const rawBudget = Math.floor(policy.trigger * RAW_WINDOW_BUDGET_RATIO);
    anchorTurnId = pickReadAnchor(messages, { keepRawTurns: RAW_WINDOW_KEEP_TURNS, rawBudget });
    if (anchorTurnId) rolling = await compactionRepo.findSummaryAtOrBefore(deps.taskId, anchorTurnId);
  }
  const taskContext = rolling ? renderRollingSummary(rolling.payload) : "";

  // ─── 2. Raw window = rolling anchor 之后的消息 ─────────────────
  // anchor（= lastSummarizedAssistantId）已被 summary 覆盖，故 window 从其后一条消息开始。
  // 无 rolling → 所有消息均为 raw（冷启动 / 首次 summarize 之前）。悬空 anchor（append-only
  // 意味着这不应发生）回落为全 raw —— 防御性处理，从不抛出。
  const rawWindow = sliceRawWindow(
    messages,
    rolling?.assistantId ?? null,
    deps.taskId,
    log,
    "compaction.rolling_anchor_missing",
  );

  // ─── 3. Tail offload —— 超大用户粘贴文本 → 文件 ─────────────────────────
  const tailBudget = Math.floor(policy.trigger * TAIL_OFFLOAD_RATIO);
  const offloaded = await offloadHugeUserTexts(rawWindow, deps, tailBudget);

  // ─── 4. 组装 [Task Context] + [raw window] ─────────────────────────
  // asUIMessages 将 AppMessage[] 收窄为 AppUIMessage[]（丢弃 meta）。
  // Task Context 是 **user** 消息，而非 system：它是压缩后的对话 history（发生了什么），
  // 不是 constitution（agent 的规则 —— 那属于顶层 `instructions`）。把 history 塞进 system
  // 会错误地将其归类为权威指令。（避免 system 的理由不是 caching —— system prompt 本就被
  // 合理缓存，constitution 自身的 breakpoint 无论如何仍有效，且两种做法下 Task Context 都占
  // 同一个 ② breakpoint；理由纯属语义。）`markTaskContextAnchor` 给它打标记，使 cache-anchor
  // 逻辑（`computeInnerAnchors`）按标记而非 role 定位它。
  // Path 形式的 file part（沙箱上传）→ 文本引用的转换发生在 toModelMessages 内部
  //（唯一的 model 边界接缝），故此处不重复。
  const conversationMessages = await toModelMessages(asUIMessages(offloaded));
  const modelMessages: ModelMessage[] = taskContext
    ? [markTaskContextAnchor({ role: "user", content: taskContext }), ...conversationMessages]
    : conversationMessages;

  log.info("compaction.prefix_built", {
    taskId: deps.taskId,
    targetAnchor: anchorTurnId,
    rollingAnchor: rolling?.assistantId ?? null,
    taskContextChars: taskContext.length,
    rawWindowMessages: offloaded.length,
  });

  return modelMessages;
}
