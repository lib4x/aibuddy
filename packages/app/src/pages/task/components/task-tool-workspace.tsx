import { useCallback, useEffect, useMemo, useRef } from "react";
import { Blocks, ChevronLeft, ChevronRight, Clock, XCircle } from "lucide-react";
import { useTranslation } from "react-i18next";

import type { ToolComponentProps, ToolEntry, ZapvolMessage } from "@zapvol/common";
import { extractToolName } from "@zapvol/common/ai/utils";

import { TOOL_STATE_ICONS } from "@/components/ai-elements/tool-state-config";
import { ToolViewProvider } from "@/components/ai-elements/tool-view";
import { Button } from "@/components/ui/button";
import { useActiveToolCallId, useToolActions } from "@/stores/tool-store";

import { clientToolConfigs } from "../client-tool-configs";
import { resolveLivePart } from "../hooks/use-task-messages";

interface TaskToolWorkspaceProps {
  toolParts: ToolEntry[];
  toolIndexById: Map<string, number>;
  messages: ZapvolMessage[];
  addToolOutput?: ToolComponentProps["addToolOutput"];
  addToolApprovalResponse?: ToolComponentProps["addToolApprovalResponse"];
}

/**
 * Tool detail panel — Workspace (inner island)
 *
 * Renders inside the main Island as an inner bg-muted card.
 * Uses clientToolConfigs[toolName].component to render tools.
 */
export function TaskToolWorkspace({
  toolParts,
  toolIndexById,
  messages,
  addToolOutput,
  addToolApprovalResponse,
}: TaskToolWorkspaceProps) {
  const { t } = useTranslation("task");
  const activeToolCallId = useActiveToolCallId();
  const { setActiveToolCallId } = useToolActions();

  const prevToolCountRef = useRef(toolParts.length);
  const pendingSwitchRef = useRef<string | null>(null);

  // Current selection — O(1) lookup
  const { currentPartWrapper, currentIndex, totalCount } = useMemo(() => {
    if (!activeToolCallId) return { currentPartWrapper: null, currentIndex: -1, totalCount: toolParts.length };
    const index = toolIndexById.get(activeToolCallId) ?? -1;
    const wrapper = index !== -1 ? toolParts[index] : null;
    return { currentPartWrapper: wrapper, currentIndex: index, totalCount: toolParts.length };
  }, [activeToolCallId, toolParts, toolIndexById]);

  // Resolve live part for input-streaming
  const toolPart = resolveLivePart(currentPartWrapper?.part, messages);
  const toolType = toolPart?.type;

  const toolName = useMemo(() => (toolType ? extractToolName(toolType) : null), [toolType]);
  const toolConfig = useMemo(() => (toolName ? (clientToolConfigs[toolName] ?? null) : null), [toolName]);

  const ToolComponent = toolConfig?.component;
  const ToolIcon = toolConfig?.icon ?? Clock;

  // Auto-advance on new tool added
  useEffect(() => {
    const prevCount = prevToolCountRef.current;
    const currentCount = toolParts.length;
    if (currentCount > prevCount && activeToolCallId && currentIndex === prevCount - 1) {
      pendingSwitchRef.current = toolParts[currentCount - 1].part.toolCallId;
    }
    prevToolCountRef.current = currentCount;
  }, [toolParts, activeToolCallId, currentIndex]);

  useEffect(() => {
    if (pendingSwitchRef.current && toolParts.length > 0) {
      const lastTool = toolParts[toolParts.length - 1];
      if (lastTool.part.toolCallId === pendingSwitchRef.current && lastTool.part.input) {
        setActiveToolCallId(pendingSwitchRef.current);
        pendingSwitchRef.current = null;
      }
    }
  }, [toolParts, setActiveToolCallId]);

  // Navigation
  const handleClose = useCallback(() => setActiveToolCallId(null), [setActiveToolCallId]);

  const handlePrev = useCallback(() => {
    if (currentIndex > 0) setActiveToolCallId(toolParts[currentIndex - 1].part.toolCallId);
  }, [currentIndex, toolParts, setActiveToolCallId]);

  const handleNext = useCallback(() => {
    if (currentIndex < toolParts.length - 1) setActiveToolCallId(toolParts[currentIndex + 1].part.toolCallId);
  }, [currentIndex, toolParts, setActiveToolCallId]);

  if (!activeToolCallId || currentIndex === -1) return null;

  const toolState = toolPart?.state;
  const toolInput = toolPart?.input as Record<string, unknown> | undefined;
  const summary = getToolSummary(toolName, toolInput);

  return (
    <div className="animate-in slide-in-from-right-10 flex w-1/2 shrink-0 flex-col py-2 pr-2 pl-1 duration-300">
      <div className="bg-muted flex h-full flex-col gap-0 overflow-hidden rounded-lg py-0 shadow-sm">
        {/* Header */}
        <div className="flex h-12 shrink-0 items-center justify-between px-4">
          <div className="flex items-center gap-2">
            <Blocks className="text-muted-foreground size-4 shrink-0" />
            <span className="text-foreground text-sm leading-none font-medium">Workspace</span>
            <span className="text-muted-foreground/40 leading-none select-none">/</span>
            <div className="text-muted-foreground flex items-center gap-1.5 text-xs leading-none">
              <ToolIcon className="size-3.5 shrink-0" />
              {toolConfig?.category && (
                <>
                  <span className="text-muted-foreground/60">{toolConfig.category}</span>
                  <span className="text-muted-foreground/30 select-none">›</span>
                </>
              )}
              <span className="font-medium">{toolConfig?.displayName ?? toolName ?? t("workspace.processing")}</span>
            </div>
          </div>
          <Button
            variant="ghost"
            size="sm"
            className="text-muted-foreground hover:text-foreground h-7 w-7 hover:bg-transparent"
            onClick={handleClose}
          >
            <XCircle className="size-4" />
          </Button>
        </div>

        {/* Content */}
        <div className="min-h-0 flex-1 px-2 pb-0">
          {toolPart && ToolComponent && toolConfig ? (
            <ToolViewProvider displayMode={toolConfig.displayMode}>
              <ToolComponent
                part={toolPart}
                addToolOutput={addToolOutput}
                addToolApprovalResponse={addToolApprovalResponse}
              />
            </ToolViewProvider>
          ) : (
            <div className="text-muted-foreground flex h-full flex-col items-center justify-center gap-2 p-10">
              <Blocks className="size-8 opacity-20" />
              <span>No active tool selected</span>
            </div>
          )}
        </div>

        {/* Footer: summary + state | navigation */}
        <div className="flex h-10 shrink-0 items-center justify-between px-4">
          {/* Left: state + summary */}
          <div className="flex min-w-0 flex-1 items-center gap-2">
            {toolState && (TOOL_STATE_ICONS as Record<string, React.ReactNode>)[toolState]}
            {summary && (
              <>
                <span className="text-muted-foreground/30 select-none">·</span>
                <span className="text-muted-foreground min-w-0 truncate font-mono text-[11px]">{summary}</span>
              </>
            )}
          </div>

          {/* Right: navigation */}
          <div className="flex shrink-0 items-center gap-1">
            <Button
              variant="ghost"
              size="sm"
              className="text-muted-foreground hover:text-foreground h-7 w-7"
              disabled={currentIndex <= 0}
              onClick={handlePrev}
            >
              <ChevronLeft className="size-3.5" />
            </Button>
            <span className="text-foreground/80 min-w-10 text-center font-mono text-[11px] font-medium tabular-nums select-none">
              {currentIndex + 1}
              <span className="text-muted-foreground/40"> / </span>
              {totalCount}
            </span>
            <Button
              variant="ghost"
              size="sm"
              className="text-muted-foreground hover:text-foreground h-7 w-7"
              disabled={currentIndex >= totalCount - 1}
              onClick={handleNext}
            >
              <ChevronRight className="size-3.5" />
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}

// ── Helper: extract a short summary from tool input ──

const SUMMARY_MAX = 60;

function getToolSummary(toolName: string | null, input: Record<string, unknown> | undefined): string | null {
  if (!toolName || !input) return null;

  const str = (key: string) => (typeof input[key] === "string" ? (input[key] as string) : null);

  switch (toolName) {
    case "read_file":
    case "write_file":
    case "edit_file":
      return str("path");
    case "ls":
      return str("path") ?? str("directory") ?? ".";
    case "grep":
    case "glob":
      return str("pattern");
    case "execute":
      return truncate(str("command"), SUMMARY_MAX);
    case "run_code":
      return str("language") ?? truncate(str("code"), SUMMARY_MAX);
    case "tavily_search":
      return str("query");
    case "task":
      return truncate(str("description") ?? str("task"), SUMMARY_MAX);
    default:
      return null;
  }
}

function truncate(s: string | null, max: number): string | null {
  if (!s) return null;
  return s.length <= max ? s : `${s.slice(0, max)}…`;
}
