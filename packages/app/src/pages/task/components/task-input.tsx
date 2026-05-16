import { ChatAddToolApproveResponseFunction, ChatAddToolOutputFunction, ChatStatus } from "ai";

import { extractToolName, ZapvolToolPart, type ZapvolMessage } from "@zapvol/common";
import type { UserMetadata } from "@zapvol/common";

import { AgentInput } from "@/components/ai-elements/agent-input";
import { ToolViewProvider } from "@/components/ai-elements/tool-view";
import { clientToolConfigs } from "@/tools/client-tool-configs";

import type { TaskActivityPhase } from "../hooks/use-task-activity-phase";
import { McpSelector } from "./mcp-selector";
import { SkillInputOverlay } from "./skill-slash-picker";

// ─────────────────────────────────────────────
// Props
// ─────────────────────────────────────────────

export interface TaskInputProps {
  /** Task ID (optional — absent for new-task page) */
  taskId?: string;
  /** Send message callback (from useChat.sendMessage) */
  onSend: (message?: {
    text: string;
    files?: FileList | unknown[];
    metadata?: UserMetadata;
    messageId?: string;
  }) => void | Promise<void>;
  /** Chat status (from useChat.status) */
  status: ChatStatus;
  /** Stop streaming callback */
  onStop?: () => void;
  /** Current HITL tool part awaiting user input */
  hitlToolPart?: ZapvolToolPart | null;
  /** Submit tool output (from useChat.addToolOutput) */
  addToolOutput?: ChatAddToolOutputFunction<ZapvolMessage>;
  /** Add tool approval response (from useChat.addToolApprovalResponse) */
  addToolApprovalResponse?: ChatAddToolApproveResponseFunction;
  /**
   * Reserved for future use. The previous design rendered a status header here
   * during `streaming-content`; that signal has been moved entirely to the
   * conversation area (live tokens self-explain) so the input stays clean
   * across all phases.
   */
  activityPhase?: TaskActivityPhase;
}

// ─────────────────────────────────────────────
// HITL panel (config-driven)
// ─────────────────────────────────────────────

function TaskInputHITLPanel({
  part,
  addToolOutput,
  addToolApprovalResponse,
}: {
  part: ZapvolToolPart;
  addToolOutput?: ChatAddToolOutputFunction<ZapvolMessage>;
  addToolApprovalResponse?: ChatAddToolApproveResponseFunction;
}) {
  const toolName = extractToolName(part.type);
  const InputControl = clientToolConfigs[toolName]?.inputControl;
  if (!InputControl) return null;

  return (
    <ToolViewProvider displayMode="hitl">
      <InputControl part={part} addToolOutput={addToolOutput} addToolApprovalResponse={addToolApprovalResponse} />
    </ToolViewProvider>
  );
}

// ─────────────────────────────────────────────
// Replace-input-area (HITL takeover for tools with inputControl)
// ─────────────────────────────────────────────

function buildReplaceInputArea(props: TaskInputProps): React.ReactNode {
  const { hitlToolPart, addToolOutput, addToolApprovalResponse } = props;
  if (!hitlToolPart) return undefined;

  const toolName = extractToolName(hitlToolPart.type);
  const toolConfig = clientToolConfigs[toolName];
  // Only tools with `inputControl` take over the input area. Tools without it
  // (draft_schedule) have their form embedded in the chat-side `component`.
  if (!toolConfig?.inputControl) return undefined;

  return (
    <TaskInputHITLPanel
      part={hitlToolPart}
      addToolOutput={addToolOutput}
      addToolApprovalResponse={addToolApprovalResponse}
    />
  );
}

// ─────────────────────────────────────────────
// TaskInput main component
// ─────────────────────────────────────────────

export function TaskInput(props: TaskInputProps) {
  const { onSend, status, onStop, hitlToolPart } = props;
  const replaceInputArea = buildReplaceInputArea(props);
  // hitlActive only applies when textarea is still rendered (i.e., no
  // replaceInputArea). For tools with inputControl, the textarea is gone.
  // For tools without inputControl (draft_schedule, form in chat), textarea
  // remains and we disable it.
  const hitlActive = !replaceInputArea && !!hitlToolPart;

  return (
    <AgentInput
      taskId={props.taskId}
      onSend={onSend}
      status={status}
      onStop={onStop}
      replaceInputArea={replaceInputArea}
      hitlActive={hitlActive}
      // Two layers in one slot:
      //   - SkillInlineMirror — pixel-mirrored chip background behind textarea
      //   - SkillSlashPickerPopover — floating popover, portaled to body, zero
      //     layout cost (does NOT push the textarea or shrink content above)
      // Both react to the same store text; submission stays plain-text.
      textareaOverlay={<SkillInputOverlay />}
      extraTools={<McpSelector />}
    />
  );
}
