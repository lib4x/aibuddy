import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Blocks, CircleChevronLeft, CircleChevronRight, Clock, X } from "lucide-react";
import { useTranslation } from "react-i18next";

import type { ToolComponentProps, ToolEntry, ZapvolMessage } from "@zapvol/common";
import { extractToolName } from "@zapvol/common/ai/utils";

import { ToolViewProvider, ToolWorkspaceProvider } from "@/components/ai-elements/tool-view";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { resolveLivePart } from "@/hooks/use-tool-panel-entries";
import { useActiveToolCallId, useToolActions } from "@/stores/tool-store";
import { clientToolConfigs, deriveDisplayMode } from "@/tools/client-tool-configs";

interface ToolWorkspaceProps {
  toolParts: ToolEntry[];
  toolIndexById: Map<string, number>;
  messages: ZapvolMessage[];
  addToolOutput?: ToolComponentProps["addToolOutput"];
  addToolApprovalResponse?: ToolComponentProps["addToolApprovalResponse"];
}

/**
 * Tool detail panel — Workspace.
 *
 * Transport-neutral: works the same for task (WS) and chat (SSE). The only
 * difference between callers is how `toolParts` / `toolIndexById` / `messages`
 * are produced — both sources go through `useToolPanelEntries` so the shape
 * matches here.
 *
 * Single-card layout. Workspace owns the chrome (identity / state / nav / close);
 * tool components render flat into the body and project per-tool dynamic info
 * (filename, encoding, command, match count, …) into Header/Footer slots via
 * ToolWorkspaceProvider portals.
 */
export function ToolWorkspace({
  toolParts,
  toolIndexById,
  messages,
  addToolOutput,
  addToolApprovalResponse,
}: ToolWorkspaceProps) {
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

  return (
    // Flat panel — no "island" card chrome (bg-muted padding + rounded-xl border)
    // since the ResizablePanel handle now provides the conversation/workspace
    // delineation. Width is owned by the parent ResizablePanel; this component
    // fills container vertically + horizontally.
    <div className="animate-in slide-in-from-right-10 flex h-full w-full flex-col overflow-hidden duration-300">
      {/* Header: 4 段统一 size-8 hitbox + naked icon, portal content 裸 typography。
          ① ToolIcon (family identity) — ② per-tool slot (path/query/command/title) —
          ③ State icon — ④ Close。三个 icon 规格完全镜像 (size-8 容器 + size-5 icon + hover-text),
          没有 chip / pill / block 包裹,跟 portal content 形成扁平视觉系统。
          h-workspace-header 见 tailwind-theme.css 中的令牌定义,自动跟随 spacing scale。 */}
      <div className="border-border/40 h-workspace-header flex shrink-0 items-center justify-between gap-2 border-b pr-2 pl-5">
        <div className="bg-background border-border/30 flex h-8 min-w-0 flex-1 items-center gap-2 rounded-lg border pr-3 pl-1.5">
          <Tooltip>
            <TooltipTrigger asChild>
              <span className="text-muted-foreground hover:text-foreground bg-muted/60 hover:bg-muted flex size-6 shrink-0 cursor-help items-center justify-center rounded-full transition-colors">
                <ToolIcon className="size-4" />
              </span>
            </TooltipTrigger>
            <TooltipContent>{toolConfig?.name ?? toolName ?? t("workspace.processing")}</TooltipContent>
          </Tooltip>
          {/* Per-tool primary slot — ToolHeaderPath / ToolHeaderSearch / ToolHeaderCommand / ToolHeaderAgent 全部裸文本 */}
          <div ref={setHeaderSlotEl} className="flex min-w-0 flex-1 items-center gap-2" />
          {/* Fallback when tool didn't project anything: show its name so header isn't lonely */}
          {!hasHeaderContent && (
            <span className="text-muted-foreground/70 min-w-0 truncate font-mono text-xs">
              {toolConfig?.name ?? toolName ?? t("workspace.processing")}
            </span>
          )}
        </div>
        <button
          type="button"
          aria-label={t("workspace.close", { defaultValue: "Close" })}
          className="text-muted-foreground hover:text-foreground focus-visible:outline-ring flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-md transition-colors focus-visible:outline-2 focus-visible:outline-offset-2"
          onClick={handleClose}
        >
          <X className="size-4" />
        </button>
      </div>

      {/* Body: pure tool content */}
      <div className="bg-background min-h-0 flex-1">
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
        <div className="bg-background border-border/30 flex shrink-0 items-center rounded-md border">
          <button
            type="button"
            aria-label={t("workspace.prev", { defaultValue: "Previous tool" })}
            className="text-muted-foreground hover:text-foreground flex h-7 w-7 cursor-pointer items-center justify-center transition-colors disabled:cursor-not-allowed disabled:opacity-30"
            disabled={currentIndex <= 0}
            onClick={handlePrev}
          >
            <CircleChevronLeft className="size-4" />
          </button>
          <span className="text-foreground/80 min-w-10 px-1 text-center font-mono text-xs tabular-nums select-none">
            {currentIndex + 1}
            <span className="text-muted-foreground/40"> / </span>
            {totalCount}
          </span>
          <button
            type="button"
            aria-label={t("workspace.next", { defaultValue: "Next tool" })}
            className="text-muted-foreground hover:text-foreground flex h-7 w-7 cursor-pointer items-center justify-center transition-colors disabled:cursor-not-allowed disabled:opacity-30"
            disabled={currentIndex >= totalCount - 1}
            onClick={handleNext}
          >
            <CircleChevronRight className="size-4" />
          </button>
        </div>
      </div>
    </div>
  );
}
