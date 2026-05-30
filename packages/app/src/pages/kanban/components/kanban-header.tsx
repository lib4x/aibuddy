import { useState } from "react";
import { Settings, SquarePen, Trash2 } from "lucide-react";
import { useTranslation } from "react-i18next";

import { NavPanelHeader } from "@/components/layout/nav-panel-header";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useBoardDetail, useBoardList, useRemoveBoard } from "@/hooks/queries/use-kanban";

import { boardDisplayName } from "../i18n-helpers";
import { useKanbanUIStore } from "../store/kanban-store";
import { EditBoardDialog } from "./edit-board-dialog";

/**
 * Header for the kanban view. v1 scope:
 * - Board name on the left
 * - Settings dropdown with "Delete Board" only (rename / column edit removed:
 *   board name editable later, columns are template-locked in v1)
 *
 * The original header had decorative search + collaborator avatars; both
 * implied collaboration features that don't exist yet, so they're stripped.
 */
export function KanbanHeader() {
  const { t } = useTranslation("kanban");
  const { data: boards } = useBoardList();
  const activeBoardId = useKanbanUIStore((s) => s.activeBoardId);
  const setActiveBoardId = useKanbanUIStore((s) => s.setActiveBoardId);
  const currentBoard = (activeBoardId && boards?.find((b) => b.id === activeBoardId)) || boards?.[0] || null;

  // Need the full board (with `fields`) for the schema editor; the summary
  // list also carries fields but going through the by-id query keeps cache
  // invalidation consistent with the rest of the page.
  const { data: boardDetail } = useBoardDetail(currentBoard?.id);

  const removeBoard = useRemoveBoard();
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [editOpen, setEditOpen] = useState(false);

  return (
    <>
      <NavPanelHeader
        left={
          currentBoard ? (
            <span className="text-foreground truncate text-sm font-semibold">{boardDisplayName(currentBoard, t)}</span>
          ) : (
            <span className="text-sm font-semibold">{t("sidebar.title")}</span>
          )
        }
        right={
          currentBoard ? (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="ghost" size="icon-sm" className="rounded-full">
                  <Settings className="size-4" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem onClick={() => setEditOpen(true)}>
                  <SquarePen className="size-4" />
                  <span>{t("header.editBoard")}</span>
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem variant="destructive" onClick={() => setDeleteOpen(true)}>
                  <Trash2 className="size-4" />
                  <span>{t("header.deleteBoard")}</span>
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          ) : undefined
        }
      />

      {boardDetail?.board && <EditBoardDialog board={boardDetail.board} open={editOpen} onOpenChange={setEditOpen} />}

      {currentBoard && (
        <Dialog open={deleteOpen} onOpenChange={setDeleteOpen}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>{t("deleteBoard.title")}</DialogTitle>
              <DialogDescription>{t("deleteBoard.description")}</DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button variant="outline" onClick={() => setDeleteOpen(false)}>
                {t("deleteBoard.cancel")}
              </Button>
              <Button
                variant="destructive"
                onClick={() => {
                  removeBoard.mutate(currentBoard.id, {
                    onSuccess: () => setActiveBoardId(null),
                  });
                  setDeleteOpen(false);
                }}
              >
                {t("deleteBoard.delete")}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </>
  );
}
