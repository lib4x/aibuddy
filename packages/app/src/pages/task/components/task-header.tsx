import { useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, Calendar, EllipsisVertical, SquarePen, Trash2 } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";

import type { AggregatedUsage, Model } from "@zapvol/common";

import {
  Context,
  ContextCacheUsage,
  ContextContent,
  ContextContentBody,
  ContextContentFooter,
  ContextInputUsage,
  ContextOutputUsage,
  ContextReasoningUsage,
  ContextTrigger,
} from "@/components/ai-elements/context";
import { NavPanelHeader } from "@/components/layout/nav-panel-header";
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
import { useRouter } from "@/context/router-context";
import { useModelList } from "@/hooks/queries/use-model";
import { useRemoveTask, useUpdateTask } from "@/hooks/queries/use-task";
import { useSelectedModelId } from "@/stores/task-ui-store";

export interface ScheduleTriggerInfo {
  scheduleId: string;
  scheduleName: string;
}

export interface TaskHeaderProps {
  taskId?: string;
  title?: string | null;
  isActive?: boolean;
  isStreaming?: boolean;
  usage?: AggregatedUsage;
  scheduleTrigger?: ScheduleTriggerInfo | null;
}

function capitalizeProvider(provider: string): string {
  if (!provider) return provider;
  return provider.charAt(0).toUpperCase() + provider.slice(1);
}

export function TaskHeader({ taskId, title, isActive, isStreaming, usage, scheduleTrigger }: TaskHeaderProps) {
  const { t } = useTranslation("task");
  const { t: tSchedule } = useTranslation("schedule");
  const { navigate } = useRouter();
  const updateTask = useUpdateTask();
  const removeTask = useRemoveTask();

  const [renameOpen, setRenameOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [newTitle, setNewTitle] = useState(title ?? "");
  const inputRef = useRef<HTMLInputElement>(null);

  // Resolve selected model from store + model list. Per-task pinned choice
  // takes precedence over the global default — switching model on task A
  // doesn't affect task B's display.
  const selectedModelId = useSelectedModelId(taskId);
  const { data: models = [] } = useModelList();
  const selectedModel: Model | null = useMemo(
    () => models.find((m) => m.id === selectedModelId) ?? null,
    [models, selectedModelId],
  );

  useEffect(() => {
    if (renameOpen) {
      setNewTitle(title ?? "");
      setTimeout(() => inputRef.current?.select(), 50);
    }
  }, [renameOpen, title]);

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
    <div className="flex min-w-0 flex-1 flex-col">
      <div className="flex min-w-0 items-center gap-2">
        <h1 className="truncate text-sm font-semibold">{title || t("untitled")}</h1>
        {scheduleTrigger && (
          <Link
            to={`/schedules/${scheduleTrigger.scheduleId}/edit`}
            className="bg-secondary text-secondary-foreground hover:bg-secondary/80 inline-flex shrink-0 items-center gap-1 rounded-md px-1.5 py-0.5 text-xs font-medium transition-colors"
            title={tSchedule("triggeredBy", { name: scheduleTrigger.scheduleName })}
          >
            <Calendar className="size-3" />
            <span className="max-w-[120px] truncate">{scheduleTrigger.scheduleName}</span>
          </Link>
        )}
      </div>
      {selectedModel && (
        <p className="text-muted-foreground truncate text-xs">
          {selectedModel.name} · {capitalizeProvider(selectedModel.provider)}
        </p>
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

      <Context
        maxTokens={selectedModel?.contextWindow || 128_000}
        modelId={selectedModel?.id}
        usage={usage}
        usedTokens={usage?.totalTokens ?? 0}
      >
        <ContextTrigger />
        <ContextContent>
          <ContextContentBody>
            <ContextInputUsage />
            <ContextOutputUsage />
            <ContextReasoningUsage />
            <ContextCacheUsage />
          </ContextContentBody>
          <ContextContentFooter />
        </ContextContent>
      </Context>

      {taskId && (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="icon-sm" className="text-muted-foreground shrink-0">
              <EllipsisVertical className="size-4" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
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
          <div className="flex flex-col items-center gap-4 py-2 text-center">
            <div className="bg-destructive/10 flex size-12 items-center justify-center rounded-full">
              <AlertTriangle className="text-destructive size-6" />
            </div>
            <div className="flex flex-col gap-1">
              <p className="text-base font-semibold">{t("deleteTitle")}</p>
              <p className="text-muted-foreground text-sm">
                {t("deleteConfirm", { title: title || t("untitled") })}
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
              onClick={handleDelete}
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
