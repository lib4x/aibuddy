import { useState } from "react";
import { Icon } from "@iconify/react";
import { SquarePen, Trash2 } from "lucide-react";
import { useTranslation } from "react-i18next";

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
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

import { useDeleteColumn, useKanbanBoards } from "../hooks/use-kanban";
import { useKanbanUIStore } from "../store/kanban-store";
import { EditColumnDialog } from "./edit-column-dialog";

export function ColumnActionMenu({ columnId }: { columnId: string }) {
  const { t } = useTranslation("kanban");
  const { data: boards } = useKanbanBoards();
  const activeBoardId = useKanbanUIStore((s) => s.activeBoardId);
  const currentBoard = boards?.find((b) => b.id === activeBoardId) ?? boards?.[0] ?? null;

  const deleteColumnMutation = useDeleteColumn();
  const [editOpen, setEditOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="icon-sm" className="shrink-0 rounded-full">
            <Icon icon="mdi:dots-horizontal" className="size-4" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem onClick={() => setEditOpen(true)}>
            <SquarePen className="size-4" />
            <span>{t("board.editColumn")}</span>
          </DropdownMenuItem>
          <DropdownMenuItem variant="destructive" onClick={() => setDeleteOpen(true)}>
            <Trash2 className="size-4" />
            <span>{t("board.deleteColumn")}</span>
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>

      <EditColumnDialog columnId={columnId} open={editOpen} onOpenChange={setEditOpen} />

      <Dialog open={deleteOpen} onOpenChange={setDeleteOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("deleteColumn.title")}</DialogTitle>
            <DialogDescription>{t("deleteColumn.description")}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDeleteOpen(false)}>
              {t("deleteColumn.cancel")}
            </Button>
            <Button
              variant="destructive"
              onClick={() => {
                if (currentBoard) {
                  deleteColumnMutation.mutate({ boardId: currentBoard.id, columnId });
                }
                setDeleteOpen(false);
              }}
            >
              {t("deleteColumn.delete")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
