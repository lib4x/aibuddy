/**
 * 跨轮次前置还原（Prior Compaction Restorer）
 *
 * Rn 末的压缩快照由三个 index 字段描述：
 *   - compactedRounds       — round 层（restoreMessages 前置处理）
 *   - compactedToolIds     — tool 层（本模块前置还原）
 *   - compactedStageIds    — stage 层（本模块前置还原）
 *
 * 设计要点：**以 round 为单位还原**，在 restoreMessages 的 buildResult
 * per-round 转换过程中调用。这样 roundFallbacks 的 start/length 天然反映还原后布局，
 * 不会出现 post-process 调整带来的位置失配。
 *
 * Cache vs Index：
 *   - Cache（.compact.json / .stage.json）：潜在可压缩的内容
 *   - Index（compactedToolIds / compactedStageIds）：Rn 末实际应用的压缩决策
 *   本模块以 Index 为准，Cache 为数据源。index 未记录的条目即使有 cache 也不还原。
 */

import { generateId, isToolUIPart, type ModelMessage, type UIMessage } from "ai";

import { toUIMessages } from "./model-to-ui";
import { readCompactCache, readStageCache } from "./offload";
import { extractStageGroups } from "./stage-grouping";
import type { CachedStageSummary, CompactionDeps } from "./types";
import { formatSections, toModelMessages } from "./utils";

// ============================================================================
// 公开 API
// ============================================================================

/**
 * 对单个 round 的 ModelMessage 做前置还原（tool 截断 + stage 摘要）。
 *
 * 输入是某 round 的 user + assistant (+ tool) ModelMessage 序列，输出是按 Rn 末
 * index 还原后的 ModelMessage 序列（长度可能因 stage summary 插入而增加）。
 *
 * @param roundModelMessages      该 round 的 ModelMessage 序列（user + assistant+tool*）
 * @param priorCompactedToolIds   Rn 末实际截断的 toolCallId 集合
 * @param priorCompactedStageIds  Rn 末实际应用 stage 摘要的 anchorToolCallId 集合
 * @param deps                    压缩依赖（读缓存用）
 * @returns 还原后的 ModelMessage 序列
 */
export async function restoreRoundCompactions(
  roundModelMessages: ModelMessage[],
  priorCompactedToolIds: ReadonlySet<string> | undefined,
  priorCompactedStageIds: ReadonlySet<string> | undefined,
  deps: CompactionDeps,
): Promise<ModelMessage[]> {
  const toolIds = priorCompactedToolIds;
  const stageIds = priorCompactedStageIds;

  const hasTools = toolIds && toolIds.size > 0;
  const hasStages = stageIds && stageIds.size > 0;
  if (!hasTools && !hasStages) return roundModelMessages;

  let uiMessages = toUIMessages(roundModelMessages);

  // ── 还原 tool 截断 ─────────────────────────────────────────────
  // 对 assistant parts 中的 tool-uiMessages-part 按 index 查缓存、套用。
  // 不改变 UIMessage 条数，只改 parts 内容。
  if (hasTools) {
    uiMessages = await applyToolRestoration(uiMessages, toolIds, deps);
  }

  // ── 还原 stage 摘要 ────────────────────────────────────────────
  // 对 assistant 的 stage group 按 index 查缓存、重组（会增加 1 条 user summary 消息）。
  // per-round 调用时，每个 round 最多有 1 个 assistant UIMessage。
  if (hasStages) {
    uiMessages = await applyStageRestorationSingleRound(uiMessages, stageIds, deps);
  }

  return await toModelMessages(uiMessages);
}

// ============================================================================
// Tool 层还原
// ============================================================================

/**
 * 按 toolIds 从缓存还原已截断的 tool parts。幂等——同一 toolId 多次调用结果一致。
 *
 * 外部调用方（step-compactor）在每步 prepareStep 开头调用此函数，把 AI SDK
 * 重置回 raw 的 stepMessages 还原成 Rn 内已截断的状态，保证跨步 byte-identical。
 */
export async function applyToolRestoration(
  messages: UIMessage[],
  toolIds: ReadonlySet<string>,
  deps: CompactionDeps,
): Promise<UIMessage[]> {
  const next: UIMessage[] = [];
  for (const msg of messages) {
    if (msg.role !== "assistant") {
      next.push(msg);
      continue;
    }

    let changed = false;
    const newParts = await Promise.all(
      msg.parts.map(async (part) => {
        if (!isToolUIPart(part)) return part;
        if (!toolIds.has(part.toolCallId)) return part;

        const cached = await readCompactCache(deps, part.toolCallId);
        if (!cached) return part; // cache miss → 保留 raw

        changed = true;
        return applyCachedToolResult(part, cached);
      }),
    );

    next.push(changed ? ({ ...msg, parts: newParts } as UIMessage) : msg);
  }

  return next;
}

/** 将缓存的压缩结果套用到 tool part（与 tool-truncation.ts 的 applyCompactResult 对称但简化） */
function applyCachedToolResult(
  part: UIMessage["parts"][number],
  cached: { input?: Record<string, unknown>; output?: Record<string, unknown>; _offloadPath?: string },
): UIMessage["parts"][number] {
  if (!isToolUIPart(part)) return part;
  const hasOutput = part.state === "output-available";
  const rawInput = "input" in part ? part.input : undefined;
  const rawOutput = hasOutput ? part.output : undefined;

  const compactedInput = cached.input ?? rawInput;
  const compactedOutput = cached.output
    ? {
        ...cached.output,
        ...(cached._offloadPath && {
          _compacted: `Content has been compacted. Full data saved to: ${cached._offloadPath}. Use read_file to retrieve if needed.`,
        }),
      }
    : rawOutput;

  return hasOutput
    ? ({ ...part, input: compactedInput, output: compactedOutput } as UIMessage["parts"][number])
    : ({ ...part, input: compactedInput } as UIMessage["parts"][number]);
}

// ============================================================================
// Stage 层还原（single-round / all-rounds）
// ============================================================================

async function applyStageRestorationSingleRound(
  messages: UIMessage[],
  stageIds: ReadonlySet<string>,
  deps: CompactionDeps,
): Promise<UIMessage[]> {
  // 单 round 场景：最多 1 个 assistant。找到即处理，找不到则无操作。
  const assistantIdx = messages.findIndex((m) => m.role === "assistant");
  if (assistantIdx < 0) return messages;

  const restored = await tryRestoreStageAt(messages, assistantIdx, stageIds, deps);
  return restored ?? messages;
}

/**
 * 遍历全部 assistant，按 stageIds 从缓存还原每个 assistant 上已应用的 stage 摘要。
 *
 * 外部调用方（step-compactor）在每步 prepareStep 开头调用，使 stepMessages 里所有
 * 历史 assistant 的已完成 stage 都回到"Summary + 精简 assistant"形态，保证跨步一致。
 */
export async function applyStageRestorationAllRounds(
  messages: UIMessage[],
  stageIds: ReadonlySet<string>,
  deps: CompactionDeps,
): Promise<UIMessage[]> {
  if (stageIds.size === 0) return messages;

  let result = messages;
  let i = 0;
  while (i < result.length) {
    if (result[i].role !== "assistant") {
      i++;
      continue;
    }
    const restored = await tryRestoreStageAt(result, i, stageIds, deps);
    if (restored) {
      // 还原后：summary 插在 i 位置，assistant 挪到 i+1，跳过两者
      result = restored;
      i += 2;
    } else {
      i++;
    }
  }
  return result;
}

async function tryRestoreStageAt(
  messages: UIMessage[],
  assistantIdx: number,
  stageIds: ReadonlySet<string>,
  deps: CompactionDeps,
): Promise<UIMessage[] | null> {
  const assistant = messages[assistantIdx];
  const { groups, prefixParts, suffixParts, hasStages } = extractStageGroups(assistant.parts);
  if (!hasStages) return null;

  // 目标：index 记录过 + 已完成的 group（严格按 Rn 末决策还原）
  const targeted = groups.filter((g) => g.completed && stageIds.has(g.anchorToolCallId));
  if (targeted.length === 0) return null;

  // 读缓存：必须全部命中才还原（部分命中会让 rebuiltAssistant 丢失未还原 group 的 parts）
  const cachedList: CachedStageSummary[] = [];
  for (const g of targeted) {
    const hit = await readStageCache(deps, g.anchorToolCallId);
    if (!hit) return null; // 任一 cache miss → 放弃本 round 的 stage 还原（保留原样）
    cachedList.push(hit);
  }

  const active = groups.find((g) => !g.completed);

  // 构造 summary 消息 + 重建 assistant（仅含 prefix / suffix / active parts）
  const summaryText = formatStageSummaries(cachedList);
  const summaryMsg: UIMessage = {
    id: generateId(),
    role: "user",
    parts: [{ type: "text", text: summaryText }],
  };

  const activeParts = active ? active.parts : [];
  const rebuiltAssistant: UIMessage = {
    ...assistant,
    parts: [...prefixParts, ...suffixParts, ...activeParts],
  };

  return [...messages.slice(0, assistantIdx), summaryMsg, rebuiltAssistant, ...messages.slice(assistantIdx + 1)];
}

// ============================================================================
// Stage 摘要文本格式化（复用 step-summarizer 的格式，保持输出一致）
// ============================================================================

function formatStageSummaries(summaries: CachedStageSummary[]): string {
  const blocks: string[] = [
    "<system-reminder>",
    "Framework-injected summary of earlier completed work stages (compacted to save context — not a user request):",
  ];

  for (let i = 0; i < summaries.length; i++) {
    const s = summaries[i];
    blocks.push(
      formatSections(`### Stage ${i + 1}: ${s.todoContent}`, [
        { title: "Goal", text: s.stageGoal },
        { title: "Results", items: s.results },
        { title: "File Changes", items: s.fileChanges.map((f) => `\`${f.path}\`: ${f.description}`) },
        { title: "Key Decisions", items: s.keyDecisions },
      ]),
    );
  }

  blocks.push("</system-reminder>");
  return blocks.join("\n\n");
}
