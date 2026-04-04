import { useState } from "react";
import { Icon } from "@iconify/react";
import { SquarePen, Trash2 } from "lucide-react";
import { useTranslation } from "react-i18next";

import { assetUrl } from "@/lib/utils";
import { NavPanelHeader } from "@/components/layout/nav-panel-header";
import { Avatar, AvatarFallback, AvatarGroup, AvatarImage } from "@/components/ui/avatar";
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
import { Input } from "@/components/ui/input";

import { useDeleteBoard, useKanbanBoards } from "../hooks/use-kanban";
import { useKanbanUIStore } from "../store/kanban-store";
import { EditBoardDialog } from "./edit-board-dialog";

export function KanbanHeader() {
  const { t } = useTranslation("kanban");
  const { data: boards } = useKanbanBoards();
  const activeBoardId = useKanbanUIStore((s) => s.activeBoardId);
  const currentBoard = boards?.find((b) => b.id === activeBoardId) ?? boards?.[0] ?? null;

  const deleteBoardMutation = useDeleteBoard();
  const [editOpen, setEditOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);

  return (
    <>
      <NavPanelHeader
        left={
          currentBoard ? (
            <div className="flex min-w-0 items-center gap-1">
              <span className="text-foreground truncate text-sm font-semibold">{currentBoard.name}</span>
              {currentBoard.isPrivate && (
                <Button variant="ghost" size="icon-xs" className="text-destructive">
                  <Icon icon="mdi:lock-outline" className="size-4" />
                </Button>
              )}
            </div>
          ) : (
            <span className="text-sm font-semibold">Kanban</span>
          )
        }
        right={
          currentBoard ? (
            <div className="flex items-center gap-1">
              <Input
                placeholder={t("header.searchPlaceholder")}
                aria-label={t("header.searchPlaceholder")}
                className="hidden h-8 w-64 text-xs sm:block"
              />

              <AvatarGroup className="hidden sm:flex">
                <Avatar>
                  <AvatarImage src={assetUrl("images/avatar/avatar-20.jpg")} />
                  <AvatarFallback>U1</AvatarFallback>
                </Avatar>
                <Avatar>
                  <AvatarImage src={assetUrl("images/avatar/avatar-19.jpg")} />
                  <AvatarFallback>U2</AvatarFallback>
                </Avatar>
                <Avatar>
                  <AvatarImage src={assetUrl("images/avatar/avatar-10.jpg")} />
                  <AvatarFallback>U3</AvatarFallback>
                </Avatar>
              </AvatarGroup>

              <Button variant="ghost" size="icon-sm" className="rounded-full">
                <Icon icon="mdi:account-plus-outline" className="size-4" />
              </Button>

              <div className="bg-border mx-1 h-5 w-px" />

              <Button variant="ghost" size="icon-sm" className="rounded-full sm:hidden">
                <Icon icon="mdi:magnify" className="size-4" />
              </Button>
              <Button variant="ghost" size="icon-sm" className="rounded-full">
                <Icon icon="mdi:filter-outline" className="size-4" />
              </Button>
              <Button variant="ghost" size="icon-sm" className="rounded-full">
                <Icon icon="mdi:star-outline" className="size-4" />
              </Button>

              {/* Settings menu */}
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="ghost" size="icon-sm" className="rounded-full">
                    <Icon icon="mdi:cog-outline" className="size-4" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuItem onClick={() => setEditOpen(true)}>
                    <SquarePen className="size-4" />
                    <span>{t("header.editBoard")}</span>
                  </DropdownMenuItem>
                  <DropdownMenuItem variant="destructive" onClick={() => setDeleteOpen(true)}>
                    <Trash2 className="size-4" />
                    <span>{t("header.deleteBoard")}</span>
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
          ) : undefined
        }
      />

      {currentBoard && (
        <>
          <EditBoardDialog open={editOpen} onOpenChange={setEditOpen} />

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
                    deleteBoardMutation.mutate(currentBoard.id);
                    setDeleteOpen(false);
                  }}
                >
                  {t("deleteBoard.delete")}
                </Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>
        </>
      )}
    </>
  );
}
