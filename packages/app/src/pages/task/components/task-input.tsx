import { useEffect, useState } from "react";
import { ChatAddToolApproveResponseFunction, ChatAddToolOutputFunction, ChatStatus } from "ai";
import { useTranslation } from "react-i18next";

import { extractToolName, ZapvolMessagePart, ZapvolToolPart, type ZapvolMessage } from "@zapvol/common";
import type { UserMetadata } from "@zapvol/common";

import { AgentInput } from "@/components/ai-elements/agent-input";
import { ToolViewProvider } from "@/components/ai-elements/tool-view";
import { useAgentStatus } from "@/stores/task-ui-store";
import { clientToolConfigs } from "@/tools/client-tool-configs";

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
  hitlToolPart?: ZapvolMessagePart | null;
  /** Submit tool output (from useChat.addToolOutput) */
  addToolOutput?: ChatAddToolOutputFunction<ZapvolMessage>;
  /** Add tool approval response (from useChat.addToolApprovalResponse) */
  addToolApprovalResponse?: ChatAddToolApproveResponseFunction;
}

// ─────────────────────────────────────────────
// Agent running status bar
// ─────────────────────────────────────────────

function TaskInputAgentStatus({ taskId }: { taskId?: string }) {
  const agentStatus = useAgentStatus(taskId ?? "");
  const [elapsed, setElapsed] = useState(0);

  useEffect(() => {
    const start = Date.now();
    const timer = setInterval(() => {
      setElapsed(Math.floor((Date.now() - start) / 100) / 10);
    }, 100);
    return () => clearInterval(timer);
  }, [agentStatus?.text]);

  const { t } = useTranslation("task");
  const rawText = agentStatus?.text;
  const text = rawText ? t(`agentState.${rawText}`, { defaultValue: rawText }) : t("input.thinking");

  return (
    <div className="text-primary/70 flex items-center gap-2 px-4 py-2 text-sm">
      <span className="min-w-0 flex-1 truncate">{text}</span>
      <span className="shrink-0 text-xs tabular-nums opacity-60">{elapsed.toFixed(1)}s</span>
    </div>
  );
}

// ─────────────────────────────────────────────
// HITL panel (config-driven)
// ─────────────────────────────────────────────

function TaskInputHITLPanel({
  part,
  addToolOutput,
  addToolApprovalResponse,
}: {
  part: ZapvolMessagePart;
  addToolOutput?: ChatAddToolOutputFunction<ZapvolMessage>;
  addToolApprovalResponse?: ChatAddToolApproveResponseFunction;
}) {
  const toolName = extractToolName(part.type);
  const toolConfig = clientToolConfigs[toolName];
  const Component = toolConfig?.component;

  if (!Component) return null;

  return (
    <ToolViewProvider displayMode="hitl">
      <Component part={part as any} addToolOutput={addToolOutput} addToolApprovalResponse={addToolApprovalResponse} />
    </ToolViewProvider>
  );
}

// ─────────────────────────────────────────────
// Header slot (agent status / HITL panel)
// ─────────────────────────────────────────────

function buildHeaderSlot(props: TaskInputProps) {
  const { taskId, status, hitlToolPart, addToolOutput, addToolApprovalResponse } = props;

  if (hitlToolPart) {
    return (
      <TaskInputHITLPanel
        part={hitlToolPart}
        addToolOutput={addToolOutput}
        addToolApprovalResponse={addToolApprovalResponse}
      />
    );
  }

  const isActive = status === "streaming" || status === "submitted";
  if (taskId && isActive) {
    return <TaskInputAgentStatus taskId={taskId} />;
  }

  // Skill picker no longer lives here — it's portaled out via SkillInputOverlay,
  // anchored to the textarea, so it floats above without consuming layout space.
  return undefined;
}

// ─────────────────────────────────────────────
// TaskInput main component
// ─────────────────────────────────────────────

export function TaskInput(props: TaskInputProps) {
  const { onSend, status, onStop } = props;
  const headerSlot = buildHeaderSlot(props);

  return (
    <AgentInput
      taskId={props.taskId}
      onSend={onSend}
      status={status}
      onStop={onStop}
      headerSlot={headerSlot}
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
