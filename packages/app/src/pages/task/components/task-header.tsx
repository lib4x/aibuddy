import { useEffect, useMemo, useRef, useState } from "react";
import { Calendar, CircleDollarSign, EllipsisVertical, Package, SquarePen, Trash2 } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";

import type { AggregatedUsage, Model } from "@aibuddy/common";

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
import { Input } from "@/components/ui/input";
import { useRouter } from "@/context/router-context";
import { useDeliverables } from "@/hooks/queries/use-deliverables";
import { useModelList } from "@/hooks/queries/use-model";
import { useRemoveTask, useUpdateTask } from "@/hooks/queries/use-task";
import { useSelectedModelId } from "@/stores/task-ui-store";
import { useDeliverablesPanel, useToolActions } from "@/stores/tool-store";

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

export function TaskHeader({ taskId, title, isStreaming, usage, scheduleTrigger }: TaskHeaderProps) {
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

  // Task-level deliverables entry — opens the aggregate "成果" view in the workspace panel.
  const { data: deliverableFiles = [] } = useDeliverables(taskId);
  const deliverablesPanel = useDeliverablesPanel();
  const { openDeliverables, closeDeliverables } = useToolActions();
  const deliverablesActive = deliverablesPanel?.taskId === taskId;
  const toggleDeliverables = () => {
    if (deliverablesActive) closeDeliverables();
    else if (taskId) openDeliverables({ taskId, previewPath: null });
  };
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

      {/* No usage yet (task just started / nothing run) — show a static, non-interactive
          placeholder instead of an interactive trigger that would open an empty breakdown.
          Keeps the header slot stable so it doesn't shift when the first tokens land. */}
      {(usage?.totalTokens ?? 0) > 0 ? (
        <Context
          maxTokens={selectedModel?.contextWindow || 128_000}
          modelId={selectedModel?.id}
          usage={usage}
          usedTokens={usage?.totalTokens ?? 0}
          // Authoritative cost from our own model pricing (falls back to the tokenlens catalog if absent).
          pricing={
            selectedModel
              ? {
                  inputPrice: selectedModel.inputPrice,
                  outputPrice: selectedModel.outputPrice,
                  // 0 = unset → let computeCost fall back to its input-price multiple defaults.
                  cacheWritePrice: selectedModel.cacheWritePrice || undefined,
                  cacheReadPrice: selectedModel.cacheReadPrice || undefined,
                }
              : undefined
          }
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
      ) : (
        <span className="text-muted-foreground/60 flex h-8 items-center gap-1.5 px-2" title={t("usage.pending")}>
          <CircleDollarSign className="size-4" />
          <span className="text-xs tabular-nums">—</span>
        </span>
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
