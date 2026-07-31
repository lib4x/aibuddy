import { ChatAddToolApproveResponseFunction, ChatAddToolOutputFunction, ChatStatus } from "ai";

import { AppToolPart, extractToolName, type AppMessage, type AppUIMessage } from "@zapvol/common";
import type { PlanningMode, TaskApprovalMode, UserMetadata } from "@zapvol/common";

import { ToolViewProvider } from "@/components/ai-elements/tool-view";
import { AgentInput } from "@/components/message/agent-input";
import { clientToolConfigs } from "@/tools/client-tool-configs";

import type { TaskActivityPhase } from "../hooks/use-task-activity-phase";

// ─────────────────────────────────────────────
// Props — task-specific shell over the shared AgentInput.
// Mirrors the previous TaskInputV2Props one-to-one (drop-in compatible).
// ─────────────────────────────────────────────

export interface TaskInputProps {
  taskId?: string;
  /** When set, the task is bound to this model (slug) — the selector renders
   *  locked. Null/undefined → selectable (new task). */
  lockedModelSlug?: string | null;
  /** When set, the task is bound to this approval mode — the selector renders
   *  locked. Null/undefined → selectable (new task). */
  lockedApprovalMode?: TaskApprovalMode | null;
  /** When set, the task is bound to this planning mode — the selector renders
   *  locked. Null/undefined → selectable (new task). */
  lockedPlanningMode?: PlanningMode | null;
  /** Existing task: its current knowledge set (editable resource). `onKnowledgeToggle`
   *  persists a change. Undefined on the new-task path → composer draft. */
  taskKnowledgeIds?: string[] | null;
  onKnowledgeToggle?: (id: string) => void;
  onSend: (message?: {
    text: string;
    files?: FileList | unknown[];
    metadata?: UserMetadata;
    model?: { slug: string; provider: string };
    approvalMode?: TaskApprovalMode;
    planningMode?: PlanningMode;
    knowledgeIds?: string[];
    messageId?: string;
  }) => void | Promise<void>;
  status: ChatStatus;
  onStop?: () => void;
  hitlToolPart?: AppToolPart | null;
  addToolOutput?: ChatAddToolOutputFunction<AppUIMessage>;
  addToolApprovalResponse?: ChatAddToolApproveResponseFunction;
  activityPhase?: TaskActivityPhase;
}

// ─────────────────────────────────────────────
// HITL panel — rendered into AgentInput's replaceInputArea slot when the
// last assistant turn ends in an `awaitsUser` tool with input-available.
// ─────────────────────────────────────────────

function TaskInputHITLPanel({
  part,
  addToolOutput,
  addToolApprovalResponse,
}: {
  part: AppToolPart;
  addToolOutput?: ChatAddToolOutputFunction<AppUIMessage>;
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
// TaskInput main component — task-specific composition over shared AgentInput.
// ─────────────────────────────────────────────

export function TaskInput(props: TaskInputProps) {
  const { onSend, status, onStop, hitlToolPart } = props;
  const replaceInputArea = buildReplaceInputArea(props);
  // hitlActive only applies when the editor is still rendered (i.e., no
  // replaceInputArea). For tools with inputControl, the editor is gone.
  // For tools without inputControl (draft_schedule, form in chat), editor
  // remains and we disable it.
  const hitlActive = !replaceInputArea && !!hitlToolPart;

  return (
    <AgentInput
      taskId={props.taskId}
      lockedModelSlug={props.lockedModelSlug}
      showApprovalMode
      lockedApprovalMode={props.lockedApprovalMode}
      showPlanningMode
      lockedPlanningMode={props.lockedPlanningMode}
      showMcp
      showKnowledge
      taskKnowledgeIds={props.taskKnowledgeIds}
      onKnowledgeToggle={props.onKnowledgeToggle}
      showSkills
      onSend={onSend}
      status={status}
      onStop={onStop}
      replaceInputArea={replaceInputArea}
      hitlActive={hitlActive}
    />
  );
}
