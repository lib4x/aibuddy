import { Fragment, type ReactNode } from "react";
import type { FileUIPart } from "ai";
import { isFileUIPart, isReasoningUIPart, isTextUIPart } from "ai";

import type { AppMessagePart, AppToolPart, ToolComponentProps } from "@aibuddy/common";

import { ChainBridge } from "@/components/ai-elements/queue";
import { isViewSkillPart, ViewSkillGroup, viewSkillNameOf } from "@/tools/components/view-skill";

import { FilePartGroup, MessagePart } from "./message-part";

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
}: MessageBodyProps) {
  const nodes: ReactNode[] = [];
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i];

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
      nodes.push(<FilePartGroup key={i} parts={group} role={role} />);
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
        nodes.push(<ViewSkillGroup key={i} parts={run} />);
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
    nodes.push(inChain ? <ChainBridge key={i}>{partNode}</ChainBridge> : <Fragment key={i}>{partNode}</Fragment>);
  }

  return <>{nodes}</>;
}
