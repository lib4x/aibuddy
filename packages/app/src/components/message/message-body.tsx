import { Fragment, type ReactNode } from "react";
import { getToolName, isFileUIPart, isReasoningUIPart, isTextUIPart, isToolUIPart, type FileUIPart } from "ai";
import { useTranslation } from "react-i18next";

import type { AppMessagePart, AppToolPart, ToolComponentProps } from "@aibuddy/common";
import { isHiddenPart } from "@aibuddy/common";
import { TOOL_NAME_COMPLETE, TOOL_NAME_SUGGEST_ACTIONS, TOOL_NAME_TASK } from "@aibuddy/common/ai/constants";

import { ChainBridge } from "@/components/ai-elements/queue";
import { clientToolConfigs } from "@/tools/client-tool-configs";
import { TaskBatchGroup } from "@/tools/components/task";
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

function isDeliveryPart(part: AppMessagePart): boolean {
  if (!isToolUIPart(part)) return false;
  const name = getToolName(part);
  return name === TOOL_NAME_COMPLETE || name === TOOL_NAME_SUGGEST_ACTIONS;
}

/** A `task` (subagent) tool part — the unit grouped into a TaskBatchGroup when ≥2 are
 *  emitted back-to-back (a same-step parallel fan-out). */
function isTaskPart(part: AppMessagePart): part is AppToolPart {
  return isToolUIPart(part) && getToolName(part) === TOOL_NAME_TASK;
}

/**
 * 该 turn 是否正等待用户作答 —— 末尾出现一个 `awaitsUser`(HITL)工具停在 input-available /
 * approval-requested。HITL 暂停时流已结束(finishReason "tool-calls")→ terminal 为真,但这条
 * turn 并未「完成」,只是挂起等人。此时绝不能折叠:折叠会把交互问题卡收进「已处理」摘要头、
 * 用户无从作答。与 `suggest_actions`(非阻塞 chips,点了发新消息)区分——后者是已完成的结论,照常折叠。
 * 判定信号与 extractHitlPart / extractChatHitl 同源(clientToolConfigs.awaitsUser + 等待态)。
 */
function isAwaitingUserPart(part: AppMessagePart): boolean {
  if (!isToolUIPart(part)) return false;
  const config = clientToolConfigs[getToolName(part)];
  if (!config?.awaitsUser) return false;
  const state = (part as { state?: string }).state;
  return state === "input-available" || state === "approval-requested";
}

/**
 * `suggest_actions` chips are a LIVE decision point (non-blocking turn-ender): tapping one sends a
 * fresh user message. So they're only meaningful on the **last** message — once any newer message
 * exists (the tap became the user's next turn, or a new turn started), the old set is stale and
 * would mislead (still tappable → re-sends). Dropped before rendering when the message isn't last.
 */
function isSuggestActionsPart(part: AppMessagePart): boolean {
  return isToolUIPart(part) && getToolName(part) === TOOL_NAME_SUGGEST_ACTIONS;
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
 * 交付标记只认 **text（非空）、complete 与 suggest_actions**。后者是交互式结论：和 complete
 * 一样常驻展开，供用户选择下一步；其前的 interview_finish 等工具仍属于过程并折叠。
 * **reasoning 是思考（过程），不是完成标记** ——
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
    if (isDeliveryPart(part)) {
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

/** 本地化耗时格式：`3分钟 3秒` / `1小时 3分钟` / `45秒`（en: `3m 3s` / `1h 3m` / `45s`）。
 *  单位后缀由调用方按当前语言传入，避免为「h/m/s」引入 i18next 复数机制（英文单位不变复数）。 */
// `sep` sits between numeral and unit and is locale-dependent: a space in zh
// ("6 分钟 57 秒", per the app's numeral-CJK spacing convention) but empty in en
// where units are abbreviations ("6m 57s"). Groups are always space-separated.
function formatDuration(ms: number, units: { h: string; m: string; s: string; sep: string }): string {
  const total = Math.max(0, Math.round(ms / 1000));
  const h = Math.floor(total / S_IN_HOUR);
  const m = Math.floor((total % S_IN_HOUR) / S_IN_MIN);
  const s = total % S_IN_MIN;
  const { sep } = units;
  if (h > 0) return `${h}${sep}${units.h} ${m}${sep}${units.m}`;
  if (m > 0) return `${m}${sep}${units.m} ${s}${sep}${units.s}`;
  return `${s}${sep}${units.s}`;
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
  /**
   * 是否是对话中的最后一条消息（默认 true）。仅影响 `suggest_actions`:非最新消息上的 chips 是
   * 过期决策点(用户的选择已成为后续消息),渲染前剔除。默认 true 使不传该 prop 的调用方(chat /
   * legacy)保持原样。
   */
  isLastMessage?: boolean;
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
  parts: allParts,
  chainStart,
  chainEnd = -1,
  role,
  isStreaming,
  isLastMessage = true,
  addToolOutput,
  addToolApprovalResponse,
  renderPart,
  enableProcessFold = true,
  terminal = false,
  autoCollapse = false,
  processStats,
}: MessageBodyProps) {
  const { t } = useTranslation("chat");

  // Model-only context parts (e.g. the job-coach kickoff snapshot) are never rendered — the
  // model sees them, the user does not. Drop them before any indexing / folding runs. Stale
  // `suggest_actions` chips (on any non-last message) are dropped too — see isSuggestActionsPart.
  const parts = allParts.filter((p) => !isHiddenPart(p) && (isLastMessage || !isSuggestActionsPart(p)));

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

    // Merge ≥2 consecutive same-skill view_skill reads (SKILL.md + resources) into ONE narration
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

    // Group a same-step parallel fan-out of `task` calls into ONE batch card. Grouping is
    // STRICT adjacency (no gap-skip): only tasks emitted back-to-back in one step — a genuine
    // parallel dispatch — collapse together. A lone task, or tasks separated by any narrative /
    // step boundary (= separate sequential dispatches), fall through to standalone cards. This
    // keeps the batch header's "N running" honest: it only appears for truly concurrent tasks.
    if (isTaskPart(part)) {
      const run: AppToolPart[] = [part];
      let j = i + 1;
      while (j < parts.length && isTaskPart(parts[j])) {
        run.push(parts[j] as AppToolPart);
        j++;
      }
      if (run.length >= 2) {
        nodes.push({ gi, node: <TaskBatchGroup key={i} parts={run} /> });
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
  // conclusion (deliveryStart splits process from delivery) — never a turn still awaiting the
  // user (HITL pause is terminal-by-finishReason but not "done"; folding would hide the question).
  const awaitingUser = parts.some(isAwaitingUserPart);
  const deliveryStart =
    enableProcessFold && terminal && role === "assistant" && processStats && !awaitingUser
      ? findDeliveryStart(parts)
      : parts.length;
  const shouldFold = enableProcessFold && Boolean(processStats) && deliveryStart > 0 && deliveryStart < parts.length;

  if (!shouldFold || !processStats) {
    return <>{nodes.map((entry) => entry.node)}</>;
  }

  // 折叠头只展示「已用时」——读作「已用时 3分钟 3秒」。步数 / 工具数由 computeProcessStats 算出，
  // 留作将来别处（tooltip / 详情面板）复用，此处刻意不展示。整行同色（不再把耗时压成更淡的灰），
  // 「已用时」与时长是一句完整短语、无主次之分。极少数拿不到时长时回退到中性的「已处理」。
  const durationText =
    processStats.durationMs != null
      ? formatDuration(processStats.durationMs, {
          h: t("process.unitHour"),
          m: t("process.unitMin"),
          s: t("process.unitSec"),
          sep: t("process.numSep"),
        })
      : null;
  const label = (
    <span>{durationText != null ? t("process.elapsed", { duration: durationText }) : t("process.processed")}</span>
  );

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
