import { useState } from "react";
import { Icon } from "@iconify/react";
import { useTranslation } from "react-i18next";

import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { ScrollAreaShadow } from "@/components/ui/scroll-area-shadow";

import { useKanbanBoards } from "../hooks/use-kanban";
import { useKanbanUIStore } from "../store/kanban-store";
import { AddBoardDialog } from "./add-board-dialog";

export function KanbanSidebar() {
  const { t } = useTranslation("kanban");
  const { data: boards = [] } = useKanbanBoards();
  const activeBoardId = useKanbanUIStore((s) => s.activeBoardId);
  const setActiveBoardId = useKanbanUIStore((s) => s.setActiveBoardId);
  const [addBoardOpen, setAddBoardOpen] = useState(false);
  const [workspacesOpen, setWorkspacesOpen] = useState(true);

  return (
    <div className="flex h-full flex-col">
      {/* Header */}
      <div className="flex h-14 items-center gap-3 px-4">
        <div className="bg-success/10 flex size-9 items-center justify-center rounded-lg">
          <Icon icon="mdi:puzzle-outline" className="text-success size-4" />
        </div>
        <span className="text-foreground text-base font-medium tracking-wider">{t("sidebar.title")}</span>
      </div>

      <ScrollAreaShadow className="flex-1">
        <div className="px-4 py-2">
          {/* Boards list */}
          <Collapsible open={workspacesOpen} onOpenChange={setWorkspacesOpen}>
            <CollapsibleTrigger asChild>
              <Button variant="ghost" size="sm" className="w-full justify-between">
                <span className="text-muted-foreground text-xs font-semibold tracking-wider uppercase">
                  {t("sidebar.boards")}
                </span>
                <Icon
                  icon="mdi:chevron-down"
                  className={cn("text-muted-foreground size-4 transition-transform", workspacesOpen && "rotate-180")}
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
                    <Icon icon={board.isPrivate ? "mdi:lock-outline" : "mdi:puzzle-outline"} className="size-4" />
                    <span className="truncate">{board.name}</span>
                  </Button>
                ))}
              </div>
            </CollapsibleContent>
          </Collapsible>

          <Button
            variant="ghost"
            size="sm"
            className="mt-2 w-full justify-start gap-2"
            onClick={() => setAddBoardOpen(true)}
          >
            <Icon icon="mdi:plus-circle-outline" className="size-4" />
            <span>{t("sidebar.newBoard")}</span>
          </Button>
        </div>
      </ScrollAreaShadow>

      <AddBoardDialog open={addBoardOpen} onOpenChange={setAddBoardOpen} />
    </div>
  );
}
