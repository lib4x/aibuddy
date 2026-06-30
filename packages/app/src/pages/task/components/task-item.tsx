import { useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  CalendarClock,
  Clock,
  ClockAlert,
  EllipsisVertical,
  Loader2,
  Pin,
  SquarePen,
  Trash2,
} from "lucide-react";
import { useTranslation } from "react-i18next";

import type { Task } from "@zapvol/common";

import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { SidebarMenuAction, SidebarMenuButton, SidebarMenuItem } from "@/components/ui/sidebar";
import { useRouter } from "@/context/router-context";
import { useRemoveTask, useUpdateTask } from "@/hooks/queries/use-task";
import { useCurrentTaskId } from "@/stores/task-ui-store";

interface TaskItemProps {
  task: Task;
}

export function TaskItem({ task }: TaskItemProps) {
  const { t } = useTranslation("task");
  const { navigate } = useRouter();
  const currentTaskId = useCurrentTaskId();
  const isActive = currentTaskId === task.id;

  const updateTask = useUpdateTask();
  const removeTask = useRemoveTask();

  const [renameOpen, setRenameOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [newTitle, setNewTitle] = useState(task.title ?? "");
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (renameOpen) {
      setNewTitle(task.title ?? "");
      setTimeout(() => inputRef.current?.select(), 50);
    }
  }, [renameOpen, task.title]);

  const handleTogglePin = (e: Event) => {
    e.preventDefault();
    updateTask.mutate({ id: task.id, data: { isPinned: !task.isPinned } });
  };

  const handleRenameConfirm = () => {
    if (newTitle.trim() && newTitle.trim() !== task.title) {
      updateTask.mutate({ id: task.id, data: { title: newTitle.trim() } });
    }
    setRenameOpen(false);
  };

  const handleDeleteConfirm = () => {
    removeTask.mutate(task.id);
    // 删除的若是当前打开的 task,页面仍停在 /tasks/{deletedId}(已不存在),跳回列表页。
    if (isActive) {
      navigate("/tasks");
    }
    setDeleteOpen(false);
  };

  // HITL 优先级高于"运行中"——当 agent 停下等待用户响应时,这是更重要的可操作状态。
  // 颜色用 amber 与 primary(运行中)区分,提示用户"该你了"。
  const awaitingInput = !!task.awaitingUserInputAt;
  const tooltip = awaitingInput
    ? `${task.title || t("untitled")} — ${t("awaitingInput")}`
    : task.isRunning
      ? `${task.title || t("untitled")} — ${t("running")}`
      : task.title || t("untitled");

  return (
    <>
      <SidebarMenuItem>
        <SidebarMenuButton
          isActive={isActive}
          tooltip={tooltip}
          size="sm"
          onClick={() => navigate(`/tasks/${task.id}`)}
          className={cn(
            "cursor-default",
            awaitingInput && "text-amber-600 hover:text-amber-700 dark:text-amber-400 dark:hover:text-amber-300",
            !awaitingInput && task.isRunning && "text-primary hover:text-primary/90",
          )}
        >
          {awaitingInput ? (
            <ClockAlert
              className="size-4 shrink-0 text-amber-600 dark:text-amber-400"
              aria-label={t("awaitingInput")}
            />
          ) : task.isRunning ? (
            <Loader2 className="text-primary size-4 shrink-0 animate-spin" aria-label={t("running")} />
          ) : task.isPinned ? (
            <Pin className="size-4 shrink-0" />
          ) : task.scheduleId ? (
            <CalendarClock className="size-4 shrink-0" aria-label={t("triggeredBySchedule")} />
          ) : (
            <Clock className="size-4 shrink-0" />
          )}
          <span className={cn("truncate", !task.title && "text-muted-foreground italic")}>
            {task.title || t("untitled")}
          </span>
        </SidebarMenuButton>

        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <SidebarMenuAction showOnHover className="cursor-pointer hover:bg-transparent! active:bg-transparent!">
              <EllipsisVertical />
              <span className="sr-only">{t("moreActions")}</span>
            </SidebarMenuAction>
          </DropdownMenuTrigger>
          <DropdownMenuContent side="bottom" align="end">
            <DropdownMenuItem onSelect={handleTogglePin}>
              <Pin className="size-4" />
              <span>{task.isPinned ? t("unpin") : t("pin")}</span>
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => setRenameOpen(true)}>
              <SquarePen className="size-4" />
              <span>{t("rename")}</span>
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={() => setDeleteOpen(true)} className="text-destructive focus:text-destructive">
              <Trash2 className="size-4" />
              <span>{t("delete")}</span>
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </SidebarMenuItem>

      {/* Rename dialog */}
      <Dialog open={renameOpen} onOpenChange={setRenameOpen}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>{t("renameTitle")}</DialogTitle>
          </DialogHeader>
          <Input
            ref={inputRef}
            value={newTitle}
            onChange={(e) => setNewTitle(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") handleRenameConfirm();
            }}
          />
          <DialogFooter>
            <Button variant="outline" size="sm" onClick={() => setRenameOpen(false)}>
              {t("cancel")}
            </Button>
            <Button size="sm" onClick={handleRenameConfirm} disabled={!newTitle.trim()}>
              {t("confirm")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Delete confirmation dialog */}
      <Dialog open={deleteOpen} onOpenChange={setDeleteOpen}>
        <DialogContent className="sm:max-w-sm">
          <div className="flex flex-col items-center gap-4 py-2 text-center">
            <div className="bg-destructive/10 flex size-12 items-center justify-center rounded-full">
              <AlertTriangle className="text-destructive size-6" />
            </div>
            <div className="flex flex-col gap-1">
              <p className="text-base font-semibold">{t("deleteTitle")}</p>
              <p className="text-muted-foreground text-sm">
                {t("deleteConfirm")}
                <br />
                {t("deleteWarning")}
              </p>
            </div>
          </div>
          <DialogFooter className="mt-2">
            <Button variant="outline" size="sm" className="flex-1" onClick={() => setDeleteOpen(false)}>
              {t("cancel")}
            </Button>
            <Button
              size="sm"
              className="flex-1 bg-red-600 text-white opacity-80 hover:bg-red-700 hover:opacity-100"
              onClick={handleDeleteConfirm}
            >
              <Trash2 className="size-4" />
              {t("delete")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
