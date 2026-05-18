"use client";

import { useReducer } from "react";
import type { UIMessageChunk } from "ai";
import { AlertTriangle, CheckCircle, FileText, Wrench } from "lucide-react";
import { useTranslation } from "react-i18next";

import type { AgentStreamChunk, ToolComponentProps, ToolStreamChunk } from "@zapvol/common";
import type { TaskInput, TaskOutput } from "@zapvol/common/tools/task.tool";

import { Shimmer } from "@/components/ai-elements/shimmer";
import {
  ToolBarHeader,
  ToolContent,
  ToolHeaderAgent,
  ToolHeaderBadge,
  ToolRoot,
  ToolStatusBar,
} from "@/components/ai-elements/tool-view";
import { clientToolConfigs } from "@/tools/client-tool-configs";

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
        .reduce((s, c) => agentLiveReducer(s, c.data as UIMessageChunk), INITIAL_LIVE_STATE);
    },
  );

  // Re-derive state from chunks on each render (chunks array grows via zustand reactivity)
  const liveState = chunks
    .filter((c): c is AgentStreamChunk => c.kind === "agent")
    .reduce((s, c) => agentLiveReducer(s, c.data as UIMessageChunk), INITIAL_LIVE_STATE);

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
      {liveState.toolCalls.map((tc) => {
        const Icon = clientToolConfigs[tc.toolName]?.icon ?? Wrench;
        return (
          <div key={tc.toolCallId} className="bg-muted/20 flex items-center gap-2 rounded border px-2 py-1.5 text-xs">
            <Icon className="text-muted-foreground/70 h-3 w-3 shrink-0" />
            {tc.done ? (
              <>
                <span className="text-muted-foreground font-mono">{tc.toolName}</span>
                <CheckCircle className="text-success/70 ml-auto h-3 w-3" />
              </>
            ) : (
              <Shimmer as="span" className="font-mono text-xs">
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

function basename(p: string): string {
  const parts = p.split(/[/\\]/).filter(Boolean);
  return parts[parts.length - 1] ?? p;
}

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export const TaskComponent = ({
  part,
  streamChunks = [],
}: ToolComponentProps<TaskOutput> & { streamChunks?: ToolStreamChunk[] }) => {
  const { t } = useTranslation("common");
  const input = part.input as TaskInput | undefined;
  const output = part.output;
  const isRunning = part.state === "input-available";
  const hasArtifacts = output?.artifacts && output.artifacts.length > 0;
  const hasSkipped = output?.skipped && output.skipped.length > 0;

  return (
    <ToolRoot>
      <ToolBarHeader state={part.state}>
        <ToolHeaderAgent title={input?.description} />
        {input?.subagent_type && <ToolHeaderBadge>{input.subagent_type}</ToolHeaderBadge>}
      </ToolBarHeader>

      <ToolContent>
        <div className="space-y-2">
          {input?.prompt && (
            <p className="text-muted-foreground line-clamp-3 text-xs whitespace-pre-wrap">{input.prompt}</p>
          )}
          {isRunning && <AgentLiveView chunks={streamChunks} />}

          {/* Subagent's complete() summary */}
          {!isRunning && output?.summary && (
            <p className="text-foreground text-xs leading-relaxed whitespace-pre-wrap">{output.summary}</p>
          )}

          {/* Delivered artifacts */}
          {hasArtifacts && (
            <div className="space-y-1">
              {output!.artifacts.map((a) => (
                <div
                  key={a.path}
                  className="bg-muted/20 flex items-center gap-2 rounded border px-2 py-1.5 text-xs"
                  title={a.path}
                >
                  <FileText className="text-muted-foreground h-3 w-3 shrink-0" />
                  <span className="font-mono">{basename(a.path)}</span>
                  <span className="text-muted-foreground ml-auto">{formatSize(a.size)}</span>
                </div>
              ))}
            </div>
          )}

          {/* Skipped paths — subagent claimed delivery but file missing */}
          {hasSkipped && (
            <div className="space-y-1">
              {output!.skipped!.map((s) => (
                <div
                  key={s.path}
                  className="bg-destructive/5 text-destructive flex items-center gap-2 rounded border px-2 py-1.5 text-xs"
                  title={s.reason}
                >
                  <AlertTriangle className="h-3 w-3 shrink-0" />
                  <span className="font-mono">{basename(s.path)}</span>
                  <span className="ml-auto opacity-70">{s.reason}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      </ToolContent>

      {(isRunning || part.state === "output-available") && (
        <ToolStatusBar>
          {isRunning ? (
            <Shimmer as="span" className="text-[11px]">
              {t("tools.task.running")}
            </Shimmer>
          ) : (
            <span className="flex items-center gap-1.5">
              <CheckCircle className="text-success/80 size-3" />
              {hasArtifacts
                ? t("tools.task.delivered", { count: output!.artifacts.length })
                : t("tools.task.completed")}
            </span>
          )}
        </ToolStatusBar>
      )}
    </ToolRoot>
  );
};
