import { useEffect, useRef, useState } from "react";
import { Calendar, Copy, EllipsisVertical, Link2, Package, Pin, PinOff, SquarePen, Trash2 } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { toast } from "sonner";

import type { AggregatedUsage } from "@aibuddy/common";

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
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { useRouter } from "@/context/router-context";
import { useDeliverables } from "@/hooks/queries/use-deliverables";
import { useRemoveTask, useUpdateTask } from "@/hooks/queries/use-task";
import { useDeliverablesPanel, useToolActions } from "@/stores/tool-store";

import { TaskOverview } from "./task-overview";

export interface ScheduleTriggerInfo {
  scheduleId: string;
  scheduleName: string;
}

export interface TaskHeaderProps {
  taskId?: string;
  title?: string | null;
  isActive?: boolean;
  isPinned?: boolean;
  isStreaming?: boolean;
  usage?: AggregatedUsage;
  scheduleTrigger?: ScheduleTriggerInfo | null;
}

export function TaskHeader({ taskId, title, isStreaming, isPinned = false, scheduleTrigger }: TaskHeaderProps) {
  const { t } = useTranslation("task");
  const { t: tSchedule } = useTranslation("schedule");
  const { navigate } = useRouter();
  const updateTask = useUpdateTask();
  const removeTask = useRemoveTask();

  const [renameOpen, setRenameOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [newTitle, setNewTitle] = useState(title ?? "");
  const inputRef = useRef<HTMLInputElement>(null);

  // Task-level deliverables entry — opens the aggregate "成果" view in the workspace panel.
  const { data: deliverableFiles = [] } = useDeliverables(taskId);
  const deliverablesPanel = useDeliverablesPanel();
  const { openDeliverables, closeDeliverables } = useToolActions();
  const deliverablesActive = deliverablesPanel?.taskId === taskId;
  const toggleDeliverables = () => {
    if (deliverablesActive) closeDeliverables();
    else if (taskId) openDeliverables({ taskId, previewPath: null });
  };

  useEffect(() => {
    if (renameOpen) {
      setNewTitle(title ?? "");
      setTimeout(() => inputRef.current?.select(), 50);
    }
  }, [renameOpen, title]);

  const copyText = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      toast.success(t("actions.copied"));
    } catch {
      toast.error(t("actions.copyFailed"));
    }
  };
  const handleRename = () => {
    if (taskId && newTitle.trim() && newTitle.trim() !== title) {
      updateTask.mutate({ id: taskId, data: { title: newTitle.trim() } });
    }
    setRenameOpen(false);
  };

  const handleDelete = () => {
    if (taskId) {
      removeTask.mutate(taskId);
      navigate("/tasks");
    }
    setDeleteOpen(false);
  };

  const left = (
    <div className="flex min-w-0 flex-1 items-center gap-2">
      <h1 className="truncate text-sm font-semibold">{title || t("untitled")}</h1>
      {scheduleTrigger && (
        <Link
          to={`/schedules/${scheduleTrigger.scheduleId}`}
          className="bg-secondary text-secondary-foreground hover:bg-secondary/80 inline-flex shrink-0 items-center gap-1 rounded-md px-1.5 py-0.5 text-xs font-medium transition-colors"
          title={tSchedule("triggeredBy", { name: scheduleTrigger.scheduleName })}
        >
          <Calendar className="size-3" />
          <span className="max-w-[120px] truncate">{scheduleTrigger.scheduleName}</span>
        </Link>
      )}
    </div>
  );

  const right = (
    <>
      {isStreaming && (
        <span className="bg-primary/10 text-primary inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium">
          <span className="bg-primary mr-1.5 inline-block size-1.5 animate-pulse rounded-full" />
          {t("running")}
        </span>
      )}

      {taskId && (
        <TaskOverview
          taskId={taskId}
          files={deliverableFiles}
          onOpenFile={(path) => openDeliverables({ taskId, previewPath: path })}
          onOpenDeliverables={() => openDeliverables({ taskId, previewPath: null })}
        />
      )}

      {taskId && deliverableFiles.length > 0 && (
        <Button
          variant={deliverablesActive ? "secondary" : "ghost"}
          size="sm"
          className="h-7 shrink-0 gap-1 px-2 text-xs"
          onClick={toggleDeliverables}
          title={t("workspace.deliverables.title")}
        >
          <Package className="size-3.5" />
          <span className="text-muted-foreground tabular-nums">{deliverableFiles.length}</span>
        </Button>
      )}

      {taskId && (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              variant="ghost"
              size="icon-sm"
              className="text-muted-foreground shrink-0"
              aria-label={t("moreActions")}
            >
              <EllipsisVertical className="size-4" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-52">
            <DropdownMenuSub>
              <DropdownMenuSubTrigger>
                <Copy className="size-4" />
                <span>{t("actions.copy")}</span>
              </DropdownMenuSubTrigger>
              <DropdownMenuSubContent className="w-44">
                <DropdownMenuItem
                  onSelect={() => void copyText(new URL(`/tasks/${taskId}`, window.location.origin).href)}
                >
                  <Link2 className="size-4" />
                  <span>{t("actions.copyLink")}</span>
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => void copyText(title || t("untitled"))}>
                  <Copy className="size-4" />
                  <span>{t("actions.copyTitle")}</span>
                </DropdownMenuItem>
              </DropdownMenuSubContent>
            </DropdownMenuSub>
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={() => setRenameOpen(true)}>
              <SquarePen className="size-4" />
              <span>{t("rename")}</span>
            </DropdownMenuItem>
            <DropdownMenuItem
              disabled={updateTask.isPending}
              onSelect={() =>
                updateTask.mutate(
                  { id: taskId, data: { isPinned: !isPinned } },
                  { onError: () => toast.error(t("actions.updateFailed")) },
                )
              }
            >
              {isPinned ? <PinOff className="size-4" /> : <Pin className="size-4" />}
              <span>{t(isPinned ? "unpin" : "pin")}</span>
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={() => setDeleteOpen(true)} className="text-destructive focus:text-destructive">
              <Trash2 className="size-4" />
              <span>{t("delete")}</span>
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      )}
    </>
  );

  return (
    <>
      <NavPanelHeader left={left} right={right} />

      {/* Rename dialog */}
      <Dialog open={renameOpen} onOpenChange={setRenameOpen}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>{t("renameTitle")}</DialogTitle>
          </DialogHeader>
          <Input
            ref={inputRef}
            value={newTitle}
            aria-label={t("renameTitle")}
            onChange={(e) => setNewTitle(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") handleRename();
            }}
          />
          <DialogFooter>
            <Button variant="outline" size="sm" onClick={() => setRenameOpen(false)}>
              {t("cancel")}
            </Button>
            <Button size="sm" onClick={handleRename} disabled={!newTitle.trim()}>
              {t("confirm")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Delete dialog */}
      <Dialog open={deleteOpen} onOpenChange={setDeleteOpen}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <div className="flex items-start gap-3 text-left">
              <div className="bg-destructive/10 flex size-9 shrink-0 items-center justify-center rounded-full">
                <Trash2 className="text-destructive size-4" />
              </div>
              <div className="flex flex-col gap-1">
                <DialogTitle>{t("deleteTitle")}</DialogTitle>
                <DialogDescription>{t("deleteWarning")}</DialogDescription>
              </div>
            </div>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" size="sm" onClick={() => setDeleteOpen(false)}>
              {t("cancel")}
            </Button>
            <Button variant="destructive" size="sm" onClick={handleDelete}>
              {t("delete")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
