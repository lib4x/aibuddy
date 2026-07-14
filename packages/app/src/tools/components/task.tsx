"use client";

import type { UIMessageChunk } from "ai";
import { AlertTriangle, CheckCircle, FileText, Network, Wrench } from "lucide-react";
import { useTranslation } from "react-i18next";

import type { AgentStreamChunk, ToolComponentProps, ToolStreamChunk } from "@zapvol/common";
import type { TaskInput, TaskOutput } from "@zapvol/common/tools/task.tool";

import { formatBytes, getToolStatus, truncate } from "@/lib/utils";
import { Shimmer } from "@/components/ai-elements/shimmer";
import { buildVerbWithTarget } from "@/components/ai-elements/tool-compact-row";
import { useToolStreamChunks } from "@/stores/tool-store";
import { clientToolConfigs } from "@/tools/client-tool-configs";
import { CollapsibleToolLine } from "@/tools/components/collapsible-tool-line";

// ─── State machine for assembling UIMessageChunks into renderable items ──────

interface AgentLiveState {
  textSegments: { id: string; text: string }[];
  toolCalls: { toolCallId: string; toolName: string; done: boolean }[];
}

function agentLiveReducer(state: AgentLiveState, chunk: UIMessageChunk): AgentLiveState {
  switch (chunk.type) {
    case "text-start":
      return { ...state, textSegments: [...state.textSegments, { id: chunk.id, text: "" }] };
    case "text-delta": {
      const segments = state.textSegments.map((s) => (s.id === chunk.id ? { ...s, text: s.text + chunk.delta } : s));
      return { ...state, textSegments: segments };
    }
    case "tool-input-start":
      return {
        ...state,
        toolCalls: [...state.toolCalls, { toolCallId: chunk.toolCallId, toolName: chunk.toolName, done: false }],
      };
    case "tool-input-available":
    case "tool-output-available": {
      const toolCalls = state.toolCalls.map((tc) => (tc.toolCallId === chunk.toolCallId ? { ...tc, done: true } : tc));
      return { ...state, toolCalls };
    }
    default:
      return state;
  }
}

const INITIAL_LIVE_STATE: AgentLiveState = { textSegments: [], toolCalls: [] };

// ─── AgentLiveView ───────────────────────────────────────────────────────────
// The subagent's nested stream, rendered as a mini borderless transcript — text
// segments as muted paragraphs, tool calls as one narrative line each (icon ·
// name · check), matching the chat stream's own tool-row typography. Chunks come
// from the tool-store, keyed by this task's toolCallId (populated by
// use-task-events.ts on TOOL_STREAM), so the loop goes live while the task runs.

function AgentLiveView({ chunks }: { chunks: ToolStreamChunk[] }) {
  const liveState = chunks
    .filter((c): c is AgentStreamChunk => c.kind === "agent")
    .reduce((s, c) => agentLiveReducer(s, c.data as UIMessageChunk), INITIAL_LIVE_STATE);

  if (liveState.textSegments.length === 0 && liveState.toolCalls.length === 0) return null;

  return (
    <div className="space-y-1">
      {liveState.textSegments.map((seg) =>
        seg.text ? (
          <p key={seg.id} className="text-muted-foreground text-xs leading-relaxed whitespace-pre-wrap">
            {seg.text}
          </p>
        ) : null,
      )}
      {liveState.toolCalls.map((tc) => {
        const Icon = clientToolConfigs[tc.toolName]?.icon ?? Wrench;
        return (
          <div key={tc.toolCallId} className="text-muted-foreground flex items-center gap-2 py-0.5 text-sm">
            <Icon className="size-3.5 shrink-0" />
            {tc.done ? (
              <>
                <span className="min-w-0 truncate">{tc.toolName}</span>
                <CheckCircle className="text-success/70 ml-auto size-3 shrink-0" />
              </>
            ) : (
              <Shimmer as="span" className="text-sm">
                {tc.toolName}
              </Shimmer>
            )}
          </div>
        );
      })}
    </div>
  );
}

// ─── TaskComponent ─────────────────────────────────────────────────────────
// Same collapsible-narrative idiom as read_file / team_create: collapsed row is
// ONE borderless line ("{type} subagent · description · N steps"); click expands
// the subagent's transcript inline (prompt → live nested calls → summary →
// delivered artifacts). No self-drawn card chrome — identity + status live in the
// row, so the old ToolRoot/ToolBarHeader/ToolStatusBar header-and-footer band is
// gone. The scroll body follows the tail while running so the loop is watchable.

function basename(p: string): string {
  const parts = p.split(/[/\\]/).filter(Boolean);
  return parts[parts.length - 1] ?? p;
}

export const TaskComponent = ({ part }: ToolComponentProps<TaskOutput>) => {
  const { t } = useTranslation("common");
  const input = part.input as TaskInput | undefined;
  const output = part.output;
  const { isPending, isError } = getToolStatus(part);
  const streamChunks = useToolStreamChunks(part.toolCallId);

  const warn = isError || output?.status === "error" || output?.status === "aborted";
  const hasArtifacts = output?.artifacts && output.artifacts.length > 0;
  const hasSkipped = output?.skipped && output.skipped.length > 0;

  const verb =
    !isPending && input?.subagent_type
      ? t("tools.task.subagent", { type: input.subagent_type })
      : t("tools.task.title");
  const target = input?.description ? truncate(input.description, 64) : undefined;
  const primary = isPending ? t("tools.task.running") : buildVerbWithTarget(verb, target);
  const secondary = !isPending && output?.steps != null ? t("tools.task.steps", { count: output.steps }) : undefined;

  return (
    <CollapsibleToolLine
      part={part}
      icon={<Network className="size-3.5" />}
      primary={primary}
      secondary={secondary}
      iconColor={warn ? "text-warning" : undefined}
    >
      <div className="space-y-2">
        {input?.prompt && <p className="text-muted-foreground text-xs whitespace-pre-wrap">{input.prompt}</p>}

        {isPending && <AgentLiveView chunks={streamChunks} />}

        {/* Subagent's complete() summary */}
        {!isPending && output?.summary && (
          <p className="text-foreground text-xs leading-relaxed whitespace-pre-wrap">{output.summary}</p>
        )}

        {/* Delivered artifacts */}
        {hasArtifacts && (
          <div className="space-y-0.5">
            {output!.artifacts.map((a) => (
              <div key={a.path} className="text-muted-foreground flex items-center gap-2 py-0.5 text-sm" title={a.path}>
                <FileText className="size-3.5 shrink-0" />
                <span className="min-w-0 truncate">{basename(a.path)}</span>
                <span className="text-muted-foreground/70 ml-auto shrink-0 text-xs">{formatBytes(a.size)}</span>
              </div>
            ))}
          </div>
        )}

        {/* Skipped paths — subagent claimed delivery but file missing */}
        {hasSkipped && (
          <div className="space-y-0.5">
            {output!.skipped!.map((s) => (
              <div key={s.path} className="text-destructive flex items-center gap-2 py-0.5 text-sm" title={s.reason}>
                <AlertTriangle className="size-3.5 shrink-0" />
                <span className="min-w-0 truncate">{basename(s.path)}</span>
                <span className="ml-auto shrink-0 text-xs opacity-70">{s.reason}</span>
              </div>
            ))}
          </div>
        )}
      </div>
    </CollapsibleToolLine>
  );
};
