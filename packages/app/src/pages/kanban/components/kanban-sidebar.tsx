import { useState } from "react";
import { ChevronDown, Plus, Puzzle } from "lucide-react";
import { useTranslation } from "react-i18next";

import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { ScrollAreaShadow } from "@/components/ui/scroll-area-shadow";
import { useBoardList } from "@/hooks/queries/use-kanban";

import { useKanbanUIStore } from "../store/kanban-store";
import { AddBoardDialog } from "./add-board-dialog";

/**
 * Sidebar for the kanban module — board list + new-board action.
 * Wired into the main layout via `nav-secondary.tsx`.
 */
export function KanbanSidebar() {
  const { t } = useTranslation("kanban");
  const { data: boards = [] } = useBoardList();
  const activeBoardId = useKanbanUIStore((s) => s.activeBoardId);
  const setActiveBoardId = useKanbanUIStore((s) => s.setActiveBoardId);
  const [addOpen, setAddOpen] = useState(false);
  const [boardsOpen, setBoardsOpen] = useState(true);

  return (
    <div className="flex h-full flex-col">
      <div className="flex h-14 items-center gap-3 px-4">
        <div className="bg-success/10 flex size-9 items-center justify-center rounded-lg">
          <Puzzle className="text-success size-4" />
        </div>
        <span className="text-foreground text-base font-medium tracking-wider">{t("sidebar.title")}</span>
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
                {boards.map((board) => (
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
                    <Puzzle className="size-4" />
                    <span className="truncate">{board.name}</span>
                  </Button>
                ))}
                {boards.length === 0 && (
                  <p className="text-muted-foreground px-2 py-1 text-xs">{t("sidebar.empty")}</p>
                )}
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
