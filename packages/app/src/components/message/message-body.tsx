import { Fragment, type ReactNode } from "react";
import { getToolName, isFileUIPart, isReasoningUIPart, isTextUIPart, isToolUIPart, type FileUIPart } from "ai";
import { useTranslation } from "react-i18next";

import type { AppMessagePart, AppToolPart, ToolComponentProps } from "@aibuddy/common";
import { TOOL_NAME_COMPLETE } from "@aibuddy/common/ai/constants";

import { ChainBridge } from "@/components/ai-elements/queue";
import { isViewSkillPart, ViewSkillGroup, viewSkillNameOf } from "@/tools/components/view-skill";

import { FilePartGroup, MessagePart } from "./message-part";
import { ProcessCollapsible } from "./process-collapsible";

/** Step-start markers and empty narrative — non-rendering filler that may sit between two
 *  consecutive same-skill view_skill reads; skipped when grouping them so a step boundary
 *  doesn't break the run. */
function isSkippableGap(part: AppMessagePart): boolean {
  if (part.type === "step-start") return true;
  if (isTextUIPart(part) || isReasoningUIPart(part)) {
    const text = (part as { text?: string }).text;
    return !text || !text.trim();
  }
  return false;
}

function isCompletePart(part: AppMessagePart): boolean {
  return isToolUIPart(part) && getToolName(part) === TOOL_NAME_COMPLETE;
}

/** 折叠头摘要（步数 / 工具数 / 耗时）；由调用方在 RAW parts + metadata 上算好传入。 */
export interface ProcessStatsMeta {
  stepCount: number;
  toolCount: number;
  durationMs?: number;
}

/**
 * 交付区起点 —— 从尾部回扫，把末尾连续的「交付」part 视为结论（常展开），其前的一切都是
 * 「过程」（折进摘要头）。
 *
 * 交付标记只认 **text（非空）与 complete**。**reasoning 是思考（过程），不是完成标记** ——
 * 非空 reasoning 作为过程边界让回扫终止（它落进折叠里，且本身已是自折叠的「思考」块）；空
 * reasoning / step-start / 空 text 是不渲染的填充，透明跳过、不算交付。
 *
 * 与 stage chain（write_todos / plan）折叠**完全独立**：这里只看「末尾是不是交付」，不读
 * chainStart / chainEnd、不参与 chain 的归属；chain 的时间线照常渲染，只是作为过程整体落进
 * 折叠头。两套折叠互不影响。
 *
 * 返回 parts.length 表示末尾没有真正的交付内容（未产出结论，例如以思考收尾）——此时不折叠、
 * 保持平铺，避免把一条没有答案的 turn 收成一个空壳「已处理」。
 */
function findDeliveryStart(parts: readonly AppMessagePart[]): number {
  let start = parts.length;
  let sawReal = false;
  for (let i = parts.length - 1; i >= 0; i--) {
    const part = parts[i];
    if (isCompletePart(part)) {
      sawReal = true;
      start = i;
      continue;
    }
    if (isTextUIPart(part)) {
      const text = (part as { text?: string }).text;
      if (text && text.trim()) sawReal = true;
      start = i;
      continue;
    }
    // step-start / 空 text / 空 reasoning —— 透明填充，跳过但不算交付。
    if (isSkippableGap(part)) {
      start = i;
      continue;
    }
    // 非空 reasoning、工具、文件等 —— 过程边界，回扫到此为止（reasoning 归过程、被折叠）。
    break;
  }
  return sawReal ? start : parts.length;
}

const S_IN_MIN = 60;
const S_IN_HOUR = 3600;

/** 语言中立的耗时格式：`2m 27s` / `1h 3m` / `45s`。 */
function formatDuration(ms: number): string {
  const total = Math.max(0, Math.round(ms / 1000));
  const h = Math.floor(total / S_IN_HOUR);
  const m = Math.floor((total % S_IN_HOUR) / S_IN_MIN);
  const s = total % S_IN_MIN;
  if (h > 0) return `${h}h ${m}m`;
  if (m > 0) return `${m}m ${s}s`;
  return `${s}s`;
}

export interface MessageBodyProps {
  /** Parts already merged by `useAgentMessage` (or raw user parts) */
  parts: AppMessagePart[];
  /**
   * Index of the first `write_todos` stage chain start, or -1 if no chain.
   * Caller computes via `findStageChainStart(parts)` (with any per-role
   * gates) — Body itself only consumes the result to wrap narrative parts
   * appearing after the chain in `ChainBridge`.
   */
  chainStart: number;
  /**
   * Index of the chain's closing write_todos (the last one if it's all-done),
   * or -1 if the chain is still open / streaming. Narratives strictly past
   * this index are post-completion content (the model's closing remarks,
   * `complete` tool, etc.) and render WITHOUT the ChainBridge indent — they
   * are not part of the stage chain anymore.
   *
   * Defaults to -1 (chain stays open). Callers compute via
   * `findStageChainEnd(parts)`.
   */
  chainEnd?: number;
  role: "user" | "assistant";
  isStreaming?: boolean;
  addToolOutput?: ToolComponentProps["addToolOutput"];
  addToolApprovalResponse?: ToolComponentProps["addToolApprovalResponse"];
  /**
   * Optional custom renderer for individual parts. Return a `ReactNode` to
   * replace the default `MessagePart`, or `null`/`undefined` to fall back.
   *
   * Used by chat's MessageRow to substitute `<MentionText>` for text parts
   * that contain `@mentions`. Task side leaves this undefined.
   */
  renderPart?: (part: AppMessagePart, index: number) => ReactNode | null | undefined;
  /**
   * 是否启用过程折叠（默认 true）。长对话视图（task 主流 / chat）开启；**subagent / 成员执行
   * 面板关闭**——那是一个聚焦的具体任务视图，不是长对话，用户就是要看完整过程，不该折叠。
   */
  enableProcessFold?: boolean;
  /**
   * Process fold — 该 turn 是否已终止（权威 finishReason / 非活跃流）。仅终止后才把过程收进
   * 折叠头；流式期保持平铺。与 stage chain 折叠无关，仅决定本层是否折叠。
   */
  terminal?: boolean;
  /** 刚在当前视图跑完 → 过程先展开、1s 后自动收起；历史加载直接收起。见 ProcessCollapsible。 */
  autoCollapse?: boolean;
  /**
   * 折叠头摘要（步数 / 工具数 / 耗时）。**只有 assistant turn 传入**；缺省则不折叠（用户消息、
   * legacy 视图都不传）。由调用方在 RAW parts 上算好——合并后的合成 stage part 数不到真实工具。
   */
  processStats?: ProcessStatsMeta;
}

/**
 * Shared parts iterator for assistant + user messages.
 *
 * Extracted out of MessageRow (chat / SSE) and AgentMessage (task / WS) — both
 * walk the same parts list with the same write_todos chain-bridge logic. The
 * chrome around this body (bubble vs full-width, mention handling, status
 * block placement) is the caller's job.
 */
export function MessageBody({
  parts,
  chainStart,
  chainEnd = -1,
  role,
  isStreaming,
  addToolOutput,
  addToolApprovalResponse,
  renderPart,
  enableProcessFold = true,
  terminal = false,
  autoCollapse = false,
  processStats,
}: MessageBodyProps) {
  const { t } = useTranslation("chat");

  // Each rendered node carries its group's START index (`gi`) so the process fold below can
  // partition process vs delivery without re-walking. Grouped rows (files / view_skill runs)
  // record the run's start index — the same value used for their React key.
  const nodes: { gi: number; node: ReactNode }[] = [];
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i];
    const gi = i;

    // Group a consecutive run of file parts into ONE inline-pill row, so N
    // attachments wrap on a single line instead of stacking as separate rows.
    // File parts are never narrative / never in a write_todos chain, so they
    // sit outside the chain-bridge logic below. `renderPart` only customizes
    // text (chat @mentions), so files skip it.
    if (isFileUIPart(part)) {
      const group: FileUIPart[] = [];
      let j = i;
      while (j < parts.length && isFileUIPart(parts[j])) {
        group.push(parts[j] as FileUIPart);
        j++;
      }
      nodes.push({ gi, node: <FilePartGroup key={i} parts={group} role={role} /> });
      i = j - 1;
      continue;
    }

    // Fold ≥2 consecutive same-skill view_skill reads (SKILL.md + resources) into one collapsible
    // row — otherwise they stack as N near-identical "View skill · name" lines. Skips step-start /
    // empty narrative between reads so a step boundary doesn't split the run. <2 → render normally.
    if (isViewSkillPart(part)) {
      const name = viewSkillNameOf(part);
      const run: AppToolPart[] = [part];
      let j = i + 1;
      while (j < parts.length) {
        const p = parts[j];
        if (isSkippableGap(p)) {
          j++;
          continue;
        }
        if (isViewSkillPart(p) && viewSkillNameOf(p) === name) {
          run.push(p);
          j++;
          continue;
        }
        break;
      }
      if (run.length >= 2) {
        nodes.push({ gi, node: <ViewSkillGroup key={i} parts={run} /> });
        i = j - 1;
        continue;
      }
    }

    const isNarrative = isTextUIPart(part) || isReasoningUIPart(part);
    // chainEnd === -1: chain still open (streaming or last stage not all-done)
    // → 旧行为，idx > chainStart 都进 chain，避免视觉跳。
    // chainEnd >= 0: chain 已收束 → 只有 chainStart < i <= chainEnd 才进 chain。
    const inChain = isNarrative && chainStart !== -1 && i > chainStart && (chainEnd === -1 || i <= chainEnd);
    const customNode = renderPart?.(part, i);
    const partNode = customNode ?? (
      <MessagePart
        part={part}
        role={role}
        isStreaming={isStreaming}
        addToolOutput={addToolOutput}
        addToolApprovalResponse={addToolApprovalResponse}
      />
    );
    nodes.push({
      gi,
      node: inChain ? <ChainBridge key={i}>{partNode}</ChainBridge> : <Fragment key={i}>{partNode}</Fragment>,
    });
  }

  // Process fold — collapse everything before the final delivery into one summary header.
  // Independent of the stage-chain fold: `findDeliveryStart` looks only at the trailing
  // text/complete run, never at chainStart/chainEnd. Gated by `enableProcessFold` (off for
  // subagent / member panels). Only folds a terminal assistant turn that actually produced a
  // conclusion (deliveryStart splits process from delivery).
  const deliveryStart =
    enableProcessFold && terminal && role === "assistant" && processStats ? findDeliveryStart(parts) : parts.length;
  const shouldFold = enableProcessFold && Boolean(processStats) && deliveryStart > 0 && deliveryStart < parts.length;

  if (!shouldFold || !processStats) {
    return <>{nodes.map((entry) => entry.node)}</>;
  }

  // 折叠头只展示「步数 + 耗时」——步数是更完整的过程规模代理（含纯思考轮 / 一步多工具），
  // 与工具数数值耦合，并列两者是冗余噪声。toolCount 仍由 computeProcessStats 算出，留作将来
  // 别处（tooltip / 详情面板）复用，此处刻意不展示。
  const segments: string[] = [t("process.processed")];
  if (processStats.stepCount > 0) segments.push(t("process.steps", { count: processStats.stepCount }));
  if (processStats.durationMs != null) segments.push(formatDuration(processStats.durationMs));
  const label = segments.join(" · ");

  const processNodes = nodes.filter((entry) => entry.gi < deliveryStart).map((entry) => entry.node);
  const deliveryNodes = nodes.filter((entry) => entry.gi >= deliveryStart).map((entry) => entry.node);

  return (
    <>
      <ProcessCollapsible label={label} autoCollapse={autoCollapse}>
        {processNodes}
      </ProcessCollapsible>
      {deliveryNodes}
    </>
  );
}
