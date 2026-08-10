import { useState } from "react";
import { ChevronDown, ChevronLeft, LayoutDashboard, Plus } from "lucide-react";
import { useTranslation } from "react-i18next";

import { getBoardTemplate, type KanbanBoardSummary } from "@aibuddy/common";

import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { ScrollAreaShadow } from "@/components/ui/scroll-area-shadow";
import { useBoardList } from "@/hooks/queries/use-kanban";

import { boardDisplayName } from "../i18n-helpers";
import { resolveStageIcon } from "../stage-icons";
import { useKanbanUIStore } from "../store/kanban-store";
import { AddBoardDialog } from "./add-board-dialog";

/**
 * Per-board icon resolution. Template-driven boards show the template's icon
 * (`users` for HR, `handshake` for Sales); user-customized boards (templateKey
 * is null) fall back to `LayoutDashboard` — same icon used in the main nav, so
 * "this is a board" reads consistently everywhere.
 */
function boardIcon(board: KanbanBoardSummary) {
  if (!board.templateKey) return LayoutDashboard;
  const tpl = getBoardTemplate(board.templateKey);
  return tpl?.icon ? resolveStageIcon(tpl.icon) : LayoutDashboard;
}

/**
 * Sidebar for the kanban module — board list + new-board action.
 * Rendered as the kanban drill panel by `nav-sidebar.tsx`.
 */
export function KanbanSidebar({ onBack }: { onBack?: () => void }) {
  const { t } = useTranslation("kanban");
  const { data: boards = [] } = useBoardList();
  const activeBoardId = useKanbanUIStore((s) => s.activeBoardId);
  const setActiveBoardId = useKanbanUIStore((s) => s.setActiveBoardId);
  const [addOpen, setAddOpen] = useState(false);
  const [boardsOpen, setBoardsOpen] = useState(true);

  return (
    <div className="flex h-full flex-col">
      {/* Compact drill header — matches ModuleSidebar: full-row back control
          (‹ title), only the back chevron, no other icon. */}
      <div className="px-2 py-1">
        {onBack ? (
          <button
            type="button"
            onClick={onBack}
            className="text-sidebar-foreground hover:bg-sidebar-accent flex h-8 w-full cursor-pointer items-center gap-2 rounded-md px-2 text-left transition-colors outline-none"
          >
            <ChevronLeft className="text-muted-foreground size-4 shrink-0" />
            <span className="flex-1 truncate text-sm font-semibold">{t("sidebar.title")}</span>
          </button>
        ) : (
          <div className="flex h-8 items-center gap-2 px-2">
            <span className="flex-1 truncate text-sm font-semibold">{t("sidebar.title")}</span>
          </div>
        )}
      </div>

      <ScrollAreaShadow className="flex-1">
        <div className="px-4 py-2">
          <Collapsible open={boardsOpen} onOpenChange={setBoardsOpen}>
            <CollapsibleTrigger asChild>
              <Button variant="ghost" size="sm" className="w-full justify-between">
                <span className="text-muted-foreground text-xs font-semibold tracking-wider uppercase">
                  {t("sidebar.boards")}
                </span>
                <ChevronDown
                  className={cn("text-muted-foreground size-4 transition-transform", boardsOpen && "rotate-180")}
                />
              </Button>
            </CollapsibleTrigger>
            <CollapsibleContent>
              <div className="mt-1 space-y-0.5">
                {boards.map((board) => {
                  const Icon = boardIcon(board);
                  return (
                    <Button
                      key={board.id}
                      variant="ghost"
                      size="sm"
                      className={cn(
                        "w-full justify-start gap-2",
                        activeBoardId === board.id && "bg-accent text-accent-foreground",
                      )}
                      onClick={() => setActiveBoardId(board.id)}
                    >
                      <Icon className="size-4" />
                      <span className="truncate">{boardDisplayName(board, t)}</span>
                    </Button>
                  );
                })}
                {boards.length === 0 && <p className="text-muted-foreground px-2 py-1 text-xs">{t("sidebar.empty")}</p>}
              </div>
            </CollapsibleContent>
          </Collapsible>

          <Button
            variant="ghost"
            size="sm"
            className="mt-2 w-full justify-start gap-2"
            onClick={() => setAddOpen(true)}
          >
            <Plus className="size-4" />
            <span>{t("sidebar.newBoard")}</span>
          </Button>
        </div>
      </ScrollAreaShadow>

      <AddBoardDialog open={addOpen} onOpenChange={setAddOpen} />
    </div>
  );
}
