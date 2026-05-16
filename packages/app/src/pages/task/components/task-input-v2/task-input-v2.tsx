import { ChatAddToolApproveResponseFunction, ChatAddToolOutputFunction, ChatStatus } from "ai";

import { extractToolName, ZapvolToolPart, type ZapvolMessage } from "@zapvol/common";
import type { UserMetadata } from "@zapvol/common";

import { ToolViewProvider } from "@/components/ai-elements/tool-view";
import { clientToolConfigs } from "@/tools/client-tool-configs";

import type { TaskActivityPhase } from "../../hooks/use-task-activity-phase";
import { McpSelector } from "../mcp-selector";
import { AgentInputV2 } from "./agent-input-v2";

// ─────────────────────────────────────────────
// Props — identical to v1 TaskInputProps (drop-in compatible)
// ─────────────────────────────────────────────

export interface TaskInputV2Props {
  taskId?: string;
  onSend: (message?: {
    text: string;
    files?: FileList | unknown[];
    metadata?: UserMetadata;
    messageId?: string;
  }) => void | Promise<void>;
  status: ChatStatus;
  onStop?: () => void;
  hitlToolPart?: ZapvolToolPart | null;
  addToolOutput?: ChatAddToolOutputFunction<ZapvolMessage>;
  addToolApprovalResponse?: ChatAddToolApproveResponseFunction;
  activityPhase?: TaskActivityPhase;
}

// ─────────────────────────────────────────────
// HITL panel — copied verbatim from v1 task-input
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

function buildReplaceInputArea(props: TaskInputV2Props): React.ReactNode {
  const { hitlToolPart, addToolOutput, addToolApprovalResponse } = props;
  if (!hitlToolPart) return undefined;

  const toolName = extractToolName(hitlToolPart.type);
  const toolConfig = clientToolConfigs[toolName];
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
// TaskInputV2 main component
// ─────────────────────────────────────────────

export function TaskInputV2(props: TaskInputV2Props) {
  const { onSend, status, onStop, hitlToolPart } = props;
  const replaceInputArea = buildReplaceInputArea(props);
  const hitlActive = !replaceInputArea && !!hitlToolPart;

  return (
    <AgentInputV2
      taskId={props.taskId}
      onSend={onSend}
      status={status}
      onStop={onStop}
      replaceInputArea={replaceInputArea}
      hitlActive={hitlActive}
      // No textareaOverlay slot — v2's chip rendering is baked into the
      // editor itself. SkillInlineMirror is v1-only.
      extraTools={<McpSelector />}
    />
  );
}
