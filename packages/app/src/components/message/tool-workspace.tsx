import { useCallback, useEffect, useMemo, useState } from "react";
import { Blocks, Clock, X } from "lucide-react";
import { useTranslation } from "react-i18next";

import type { AppMessage, AppMessagePart, ToolComponentProps, ToolEntry } from "@aibuddy/common";
import { extractToolName } from "@aibuddy/common/ai/utils";

import { ToolViewProvider, ToolWorkspaceProvider } from "@/components/ai-elements/tool-view";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { resolveLivePart } from "@/hooks/use-tool-panel-entries";
import { useActiveToolCallId, useToolActions } from "@/stores/tool-store";
import { clientToolConfigs, deriveDisplayMode } from "@/tools/client-tool-configs";

interface ToolWorkspaceProps {
  toolParts: ToolEntry[];
  toolIndexById: Map<string, number>;
  messages: AppMessage[];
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
 * Single-card layout. Workspace owns the chrome (identity / state / close);
 * tool components render flat into the body and project per-tool dynamic info
 * (filename, encoding, command, match count, …) into Header/Footer slots via
 * ToolWorkspaceProvider portals.
 *
 * No prev/next nav and no auto-advance: the panel shows whatever entity the
 * user clicked (direct-select), not a homogeneous tool list to page through —
 * paging / auto-switching ("联动") was removed as meaningless under that model.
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
  const { setActiveToolCallId, setSubagentTrace } = useToolActions();

  // Index persisted `data-subagent-trace` parts into the tool-store so the task
  // panel can render a subagent's execution after a reload (the live transient
  // stream is gone by then). Idempotent upsert — re-scanning every render is cheap
  // and the store skips no-op writes.
  useEffect(() => {
    for (const m of messages) {
      for (const p of m.parts ?? []) {
        if (p.type === "data-subagent-trace") {
          setSubagentTrace(p.data.toolCallId, p.data.parts as AppMessagePart[]);
        }
      }
    }
  }, [messages, setSubagentTrace]);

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

  // Current selection — O(1) lookup. No index/count needed (no nav).
  const currentPartWrapper = useMemo(() => {
    if (!activeToolCallId) return null;
    const index = toolIndexById.get(activeToolCallId) ?? -1;
    return index !== -1 ? toolParts[index] : null;
  }, [activeToolCallId, toolParts, toolIndexById]);

  // Resolve live part for input-streaming
  const toolPart = resolveLivePart(currentPartWrapper?.part, messages);
  const toolType = toolPart?.type;

  const toolName = useMemo(() => (toolType ? extractToolName(toolType) : null), [toolType]);
  const toolConfig = useMemo(() => (toolName ? (clientToolConfigs[toolName] ?? null) : null), [toolName]);

  const ToolComponent = toolConfig?.panelComponent;
  const ToolIcon = toolConfig?.icon ?? Clock;
  // 工具自己在 header 槽位渲染身份图标(如 complete 的 file-type 图标)时,
  // 不再画通用 chip,避免两个图标并排重复。
  const ownsHeaderIcon = toolConfig?.panelOwnsHeaderIcon ?? false;

  const handleClose = useCallback(() => setActiveToolCallId(null), [setActiveToolCallId]);

  if (!activeToolCallId || !currentPartWrapper) return null;

  return (
    // Flat panel — no "island" card chrome (bg-muted padding + rounded-xl border)
    // since the ResizablePanel handle now provides the conversation/workspace
    // delineation. Width is owned by the parent ResizablePanel; this component
    // fills container vertically + horizontally.
    <div className="animate-in slide-in-from-right-10 flex h-full w-full flex-col overflow-hidden duration-300">
      {/* Header: 一条扁平横带 —— 裸图标 + 裸信息 …… 关闭按钮,无内层描边盒。
          ① ToolIcon (family identity) — ② per-tool slot (path/query/command/title) — ③ Close。
          header 的 border-b 已完成"我是一个整体"的划分,内容直接平铺其上,跟投进槽位的
          ToolHeaderPath / File / Command / Search(全裸文本)形成统一扁平语言,不再重复嵌套容器。
          h-workspace-header 见 tailwind-theme.css 中的令牌定义,自动跟随 spacing scale。 */}
      <div className="border-border/40 h-workspace-header flex shrink-0 items-center justify-between gap-3 border-b pr-2 pl-5">
        <div className="flex min-w-0 flex-1 items-center gap-2">
          {!ownsHeaderIcon && (
            <Tooltip>
              <TooltipTrigger asChild>
                <span className="text-muted-foreground hover:text-foreground flex size-5 shrink-0 cursor-help items-center justify-center transition-colors">
                  <ToolIcon className="size-4" />
                </span>
              </TooltipTrigger>
              <TooltipContent>{toolConfig?.name ?? toolName ?? t("workspace.processing")}</TooltipContent>
            </Tooltip>
          )}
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

      {/* Footer: per-tool dynamic info only — no nav (direct-select model). */}
      <div className="border-border/40 flex h-10 shrink-0 items-center border-t px-5">
        <div ref={setFooterSlotEl} className="flex min-w-0 flex-1 items-center gap-3" />
      </div>
    </div>
  );
}
