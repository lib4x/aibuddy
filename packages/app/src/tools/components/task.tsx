"use client";

import { useReducer } from "react";
import type { UIMessageChunk } from "ai";
import { CheckCircle, ChevronRight, ListChecks, RefreshCcw, Wrench } from "lucide-react";

import type { AgentStreamChunk, ToolComponentProps, ToolStreamChunk } from "@zapvol/common";
import type { TaskInput, TaskOutput } from "@zapvol/common/tools/task.tool";

import { ToolContent, ToolView } from "@/components/ai-elements/tool-view";

// ─── State machine for assembling UIMessageChunks into renderable items ──────

interface AgentLiveState {
  textSegments: { id: string; text: string }[];
  toolCalls: { toolCallId: string; toolName: string; inputDelta: string; done: boolean }[];
}

function agentLiveReducer(state: AgentLiveState, chunk: UIMessageChunk): AgentLiveState {
  switch (chunk.type) {
    case "text-start":
      return {
        ...state,
        textSegments: [...state.textSegments, { id: chunk.id, text: "" }],
      };
    case "text-delta": {
      const segments = state.textSegments.map((s) => (s.id === chunk.id ? { ...s, text: s.text + chunk.delta } : s));
      return { ...state, textSegments: segments };
    }
    case "tool-input-start":
      return {
        ...state,
        toolCalls: [
          ...state.toolCalls,
          { toolCallId: chunk.toolCallId, toolName: chunk.toolName, inputDelta: "", done: false },
        ],
      };
    case "tool-input-delta": {
      const toolCalls = state.toolCalls.map((tc) =>
        tc.toolCallId === chunk.toolCallId ? { ...tc, inputDelta: tc.inputDelta + chunk.inputTextDelta } : tc,
      );
      return { ...state, toolCalls };
    }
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

// ─── AgentLiveView ─────────────────────────────────────────────────────────

function AgentLiveView({ chunks }: { chunks: ToolStreamChunk[] }) {
  const [state] = useReducer(
    (s: AgentLiveState, _: unknown) => s,
    INITIAL_LIVE_STATE,
    () => {
      // Build state by replaying all agent chunks on mount
      return chunks
        .filter((c): c is AgentStreamChunk => c.kind === "agent")
        .reduce((s, c) => agentLiveReducer(s, c.part as UIMessageChunk), INITIAL_LIVE_STATE);
    },
  );

  // Re-derive state from chunks on each render (chunks array grows via zustand reactivity)
  const liveState = chunks
    .filter((c): c is AgentStreamChunk => c.kind === "agent")
    .reduce((s, c) => agentLiveReducer(s, c.part as UIMessageChunk), INITIAL_LIVE_STATE);

  const hasContent = liveState.textSegments.length > 0 || liveState.toolCalls.length > 0;
  if (!hasContent) return null;

  return (
    <div className="space-y-2">
      {/* Text output */}
      {liveState.textSegments.map((seg) =>
        seg.text ? (
          <p key={seg.id} className="text-muted-foreground text-xs leading-relaxed whitespace-pre-wrap">
            {seg.text}
          </p>
        ) : null,
      )}

      {/* Tool calls */}
      {liveState.toolCalls.map((tc) => (
        <div key={tc.toolCallId} className="bg-muted/20 flex items-center gap-2 rounded border px-2 py-1.5 text-xs">
          <Wrench className="text-muted-foreground h-3 w-3 shrink-0" />
          <span className="text-muted-foreground font-mono">{tc.toolName}</span>
          {tc.done ? (
            <ChevronRight className="ml-auto h-3 w-3 text-emerald-500" />
          ) : (
            <RefreshCcw className="text-primary ml-auto h-3 w-3 animate-spin" />
          )}
        </div>
      ))}
    </div>
  );
}

// ─── TaskComponent ─────────────────────────────────────────────────────────

export const TaskComponent = ({
  part,
  streamChunks = [],
}: ToolComponentProps<TaskOutput> & { streamChunks?: ToolStreamChunk[] }) => {
  const input = part.input as TaskInput | undefined;
  const isRunning = part.state === "input-available";

  return (
    <ToolView
      part={part}
      title={
        <span className="flex items-center gap-1.5">
          <ListChecks className="text-primary h-3.5 w-3.5" />
          {input?.subagent_type ?? "Task"}
        </span>
      }
      footer={
        isRunning ? (
          <div className="text-muted-foreground flex w-full items-center gap-2 text-xs">
            <RefreshCcw className="text-primary h-3 w-3 animate-spin" />
            Running subagent...
          </div>
        ) : part.state === "output-available" ? (
          <div className="text-muted-foreground flex w-full items-center gap-2 text-xs">
            <CheckCircle className="h-3 w-3 text-emerald-500" />
            Completed
          </div>
        ) : undefined
      }
    >
      <ToolContent>
        <div className="space-y-2">
          {input?.description && <p className="text-muted-foreground text-xs">{input.description}</p>}
          {isRunning && <AgentLiveView chunks={streamChunks} />}
        </div>
      </ToolContent>
    </ToolView>
  );
};
