import { useMemo } from "react";
import { useTranslation } from "react-i18next";

import type { ToolEntry, ZapvolMessage } from "@zapvol/common";
import { extractToolName } from "@zapvol/common/ai/utils";

import { ToolViewProvider } from "@/components/ai-elements/tool-view";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { useActiveToolCallId, useToolActions } from "@/stores/tool-store";

interface TaskToolModalProps {
  toolParts: ToolEntry[];
  toolIndexById: Map<string, number>;
  /** Full messages list, used for input-streaming to get latest part reference */
  messages: ZapvolMessage[];
  addToolOutput?: (params: unknown) => Promise<void>;
  addToolApprovalResponse?: (...args: unknown[]) => void;
}

/**
 * Task tool modal
 *
 * Renders tools with displayMode="modal" in a centered Dialog overlay.
 */
export function TaskToolModal({
  toolParts,
  toolIndexById,
  messages,
  addToolOutput,
  addToolApprovalResponse,
}: TaskToolModalProps) {
  const { t } = useTranslation("task");
  const activeToolCallId = useActiveToolCallId();
  const { setActiveToolCallId } = useToolActions();

  // Get current selected Tool Part
  const currentPartWrapper = useMemo(() => {
    if (!activeToolCallId) return null;
    const index = toolIndexById.get(activeToolCallId) ?? -1;
    return index !== -1 ? toolParts[index] : null;
  }, [activeToolCallId, toolParts, toolIndexById]);

  // Resolve live part from messages for input-streaming
  const toolPart = useMemo(() => {
    if (!currentPartWrapper) return null;
    const part = currentPartWrapper.part as Record<string, unknown> | null;
    if (!part) return null;

    const state = (part as { state?: string })?.state;
    if (state === "input-streaming" || state === "partial-call") {
      const toolCallId = (part as { toolCallId?: string })?.toolCallId;
      if (toolCallId) {
        for (const msg of messages) {
          if (msg.role !== "assistant") continue;
          for (const p of msg.parts) {
            if ((p as { toolCallId?: string }).toolCallId === toolCallId) {
              return p;
            }
          }
        }
      }
    }

    return part;
  }, [currentPartWrapper, messages]);

  const toolType = toolPart ? (toolPart as { type?: string }).type : null;
  const toolName = toolType ? extractToolName(toolType) : null;

  // Open if current active id is found in modal tool parts list
  const isOpen = !!currentPartWrapper;

  if (!isOpen || !toolPart) return null;

  return (
    <Dialog open={true} onOpenChange={(open) => !open && setActiveToolCallId(null)}>
      <DialogContent className="flex max-h-[80vh] flex-col gap-0 overflow-hidden p-0 sm:max-w-5xl">
        <div className="flex h-full flex-col overflow-hidden px-1">
          <ToolViewProvider displayMode="modal">
            <div className="flex-1 overflow-auto p-4">
              <div className="text-muted-foreground mb-2 text-xs font-medium uppercase">
                {toolName ?? t("toolCall")}
              </div>
              <pre className="text-foreground text-sm whitespace-pre-wrap">
                {JSON.stringify((toolPart as { input?: unknown }).input, null, 2)}
              </pre>
              {(toolPart as { output?: unknown }).output != null && (
                <>
                  <div className="bg-border my-3 h-px" />
                  <pre className="text-foreground text-sm whitespace-pre-wrap">
                    {typeof (toolPart as { output?: unknown }).output === "string"
                      ? String((toolPart as { output?: unknown }).output)
                      : JSON.stringify((toolPart as { output?: unknown }).output, null, 2)}
                  </pre>
                </>
              )}
            </div>
          </ToolViewProvider>
        </div>
      </DialogContent>
    </Dialog>
  );
}
