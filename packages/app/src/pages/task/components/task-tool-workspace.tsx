import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Blocks, ChevronLeft, ChevronRight, Clock, XCircle } from "lucide-react";
import { useTranslation } from "react-i18next";

import type { ToolComponentProps, ToolEntry, ZapvolMessage } from "@zapvol/common";
import { extractToolName } from "@zapvol/common/ai/utils";

import { TOOL_STATE_ICONS } from "@/components/ai-elements/tool-state-config";
import { ToolViewProvider, ToolWorkspaceProvider } from "@/components/ai-elements/tool-view";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useActiveToolCallId, useToolActions } from "@/stores/tool-store";
import { clientToolConfigs, deriveDisplayMode } from "@/tools/client-tool-configs";

import { resolveLivePart } from "../hooks/use-task-messages";

interface TaskToolWorkspaceProps {
  toolParts: ToolEntry[];
  toolIndexById: Map<string, number>;
  messages: ZapvolMessage[];
  addToolOutput?: ToolComponentProps["addToolOutput"];
  addToolApprovalResponse?: ToolComponentProps["addToolApprovalResponse"];
}

/**
 * Tool detail panel — Workspace.
 *
 * Single-card layout. Workspace owns the chrome (identity / state / nav / close);
 * tool components render flat into the body and project per-tool dynamic info
 * (filename, encoding, command, match count, …) into Header/Footer slots via
 * ToolWorkspaceProvider portals.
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

  // Portal slot anchors — callback refs + state so context updates trigger child re-renders
  const [headerSlotEl, setHeaderSlotEl] = useState<HTMLDivElement | null>(null);
  const [footerSlotEl, setFooterSlotEl] = useState<HTMLDivElement | null>(null);

  // Track whether tool projected anything into the header slot. When empty, fall
  // back to displaying the tool name so the header isn't just a lonely icon.
  const [hasHeaderContent, setHasHeaderContent] = useState(false);
  useEffect(() => {
    if (!headerSlotEl) return;
    const update = () => setHasHeaderContent(headerSlotEl.childElementCount > 0);
    update();
    const obs = new MutationObserver(update);
    obs.observe(headerSlotEl, { childList: true });
    return () => obs.disconnect();
  }, [headerSlotEl]);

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

  const ToolComponent = toolConfig?.panelComponent;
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
  const stateIcon = toolState ? (TOOL_STATE_ICONS as Record<string, React.ReactNode>)[toolState] : null;

  return (
    <div className="animate-in slide-in-from-right-10 flex w-1/2 shrink-0 flex-col py-1.5 pr-1.5 pl-1 duration-300">
      <div className="card flex h-full flex-col overflow-hidden rounded-xl">
        {/* Header: tool icon chip (hidden for search-family tools) + primary slot + state + close */}
        {/* h-workspace-header 见 tailwind-theme.css 中的令牌定义，自动跟随 spacing scale。 */}
        <div className="border-border/40 h-workspace-header flex shrink-0 items-center justify-between gap-4 border-b px-5">
          <div className="flex min-w-0 flex-1 items-center gap-3">
            {toolConfig?.family !== "search" && (
              <Tooltip>
                <TooltipTrigger asChild>
                  <span className="bg-muted/60 text-muted-foreground flex size-8 shrink-0 cursor-help items-center justify-center rounded-md">
                    <ToolIcon className="size-4" />
                  </span>
                </TooltipTrigger>
                <TooltipContent>{toolConfig?.name ?? toolName ?? t("workspace.processing")}</TooltipContent>
              </Tooltip>
            )}
            {/* Per-tool primary slot — filename / pattern / command / search pill 等 */}
            <div ref={setHeaderSlotEl} className="flex min-w-0 flex-1 items-center gap-2" />
            {/* Fallback when tool didn't project anything: show its name so header isn't lonely */}
            {!hasHeaderContent && (
              <span className="text-muted-foreground/70 min-w-0 truncate font-mono text-xs">
                {toolConfig?.name ?? toolName ?? t("workspace.processing")}
              </span>
            )}
          </div>
          <div className="flex shrink-0 items-center gap-3">
            {stateIcon}
            <Button
              variant="ghost"
              size="sm"
              className="text-muted-foreground hover:text-foreground -mr-2 h-8 w-8"
              onClick={handleClose}
            >
              <XCircle className="size-4" />
            </Button>
          </div>
        </div>

        {/* Body: pure tool content */}
        <div className="min-h-0 flex-1">
          {toolPart && ToolComponent && toolConfig ? (
            <ToolViewProvider displayMode={deriveDisplayMode(toolConfig)}>
              <ToolWorkspaceProvider headerEl={headerSlotEl} footerEl={footerSlotEl}>
                <ToolComponent
                  part={toolPart}
                  addToolOutput={addToolOutput}
                  addToolApprovalResponse={addToolApprovalResponse}
                />
              </ToolWorkspaceProvider>
            </ToolViewProvider>
          ) : (
            <div className="text-muted-foreground flex h-full flex-col items-center justify-center gap-2 p-10">
              <Blocks className="size-8 opacity-20" />
              <span>{t("workspace.noActiveTool")}</span>
            </div>
          )}
        </div>

        {/* Footer: per-tool dynamic info | navigation */}
        <div className="border-border/40 flex h-10 shrink-0 items-center justify-between gap-4 border-t px-5">
          <div ref={setFooterSlotEl} className="flex min-w-0 flex-1 items-center gap-3" />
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
