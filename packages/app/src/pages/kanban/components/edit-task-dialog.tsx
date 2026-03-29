import { useEffect } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { Icon } from "@iconify/react";
import { Trash2 } from "lucide-react";
import { Controller, useForm } from "react-hook-form";
import { useTranslation } from "react-i18next";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";

import { useDeleteTask, useKanbanBoards, useUpdateTask } from "../hooks/use-kanban";
import { useKanbanUIStore } from "../store/kanban-store";
import { taskFormSchema, type TaskFormValues } from "../types";
import { AssignsField } from "./assigns-field";
import { ColorPicker } from "./color-picker";
import { LabelsField } from "./labels-field";

export function EditTaskDialog() {
  const { t } = useTranslation("kanban");
  const editingTaskId = useKanbanUIStore((s) => s.editingTaskId);
  const setEditingTaskId = useKanbanUIStore((s) => s.setEditingTaskId);

  const { data: boards } = useKanbanBoards();
  const activeBoardId = useKanbanUIStore((s) => s.activeBoardId);
  const currentBoard = boards?.find((b) => b.id === activeBoardId) ?? boards?.[0] ?? null;

  const updateTaskMutation = useUpdateTask();
  const deleteTaskMutation = useDeleteTask();

  const task = currentBoard?.tasks.find((t) => t.id === editingTaskId);
  const column = currentBoard?.columns.find((col) => col.tasks.includes(editingTaskId ?? ""));
  const open = !!task && !!column;

  const {
    register,
    handleSubmit,
    formState: { errors },
    control,
    setFocus,
    reset,
  } = useForm<TaskFormValues>({
    resolver: zodResolver(taskFormSchema),
    defaultValues: {
      title: "",
      labels: [],
      members: [],
      color: "muted",
      description: "",
    },
  });

  useEffect(() => {
    if (open && task) {
      reset({
        title: task.title,
        labels: task.labels,
        members: task.members,
        dueDate: task.dueDate,
        color: task.color,
        description: task.description ?? "",
      });
      setFocus("title");
    }
  }, [open, task, reset, setFocus]);

  const onClose = () => setEditingTaskId(null);

  const onSubmit = (formData: TaskFormValues) => {
    if (task && currentBoard) {
      updateTaskMutation.mutate({ boardId: currentBoard.id, taskId: task.id, updates: formData });
    }
    onClose();
  };

  const handleDelete = () => {
    if (task && currentBoard) {
      deleteTaskMutation.mutate({ boardId: currentBoard.id, taskId: task.id });
    }
    onClose();
  };

  if (!task || !column) return null;

  return (
    <Dialog open={open} onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="flex max-h-[85vh] flex-col gap-0 overflow-hidden p-0 sm:max-w-3xl">
        {/* Header */}
        <div className="border-border shrink-0 border-b px-5 py-3">
          <DialogTitle className="text-sm font-medium">{t("task.editTaskTitle", { title: task.title })}</DialogTitle>
        </div>

        <form onSubmit={handleSubmit(onSubmit)} autoComplete="off" className="flex min-h-0 flex-1 flex-col">
          {/* Scrollable content */}
          <div className="scrollbar-thin flex-1 overflow-y-auto px-5 py-4">
            <div className="space-y-5">
              {/* Title */}
              <div className="flex items-start gap-3">
                <Icon icon="mdi:check-circle-outline" className="text-muted-foreground mt-2 size-5" />
                <div className="flex-1 space-y-1">
                  <Textarea
                    {...register("title")}
                    placeholder={t("task.taskTitle")}
                    className="resize-none border-dashed text-lg font-medium shadow-none focus-visible:border-dashed focus-visible:ring-0"
                    rows={1}
                  />
                  {errors.title && <p className="text-destructive text-xs">{errors.title.message}</p>}
                  <p className="text-muted-foreground text-xs">
                    {t("task.inList")} <span className="font-semibold">{column.name}</span>
                  </p>
                </div>
              </div>

              {/* Labels, Members, Color */}
              <div className="flex items-start gap-3">
                <Icon icon="mdi:information-outline" className="text-muted-foreground mt-2 size-5" />
                <div className="flex-1">
                  <div className="grid grid-cols-1 gap-4">
                    <Controller
                      control={control}
                      name="labels"
                      render={({ field }) => <LabelsField value={field.value} onChange={field.onChange} />}
                    />
                    <Controller
                      control={control}
                      name="members"
                      render={({ field }) => <AssignsField value={field.value} onChange={field.onChange} />}
                    />
                    <Controller
                      control={control}
                      name="color"
                      render={({ field }) => (
                        <ColorPicker label={t("task.taskColor")} value={field.value} onChange={field.onChange} />
                      )}
                    />
                  </div>
                </div>
              </div>

              {/* Cover */}
              {task.cover && (
                <div className="flex items-start gap-3">
                  <Icon icon="mdi:image-outline" className="text-muted-foreground mt-1 size-5" />
                  <div className="max-w-xs">
                    <Label className="mb-1.5 block">{t("task.cover")}</Label>
                    <img className="w-full rounded-lg object-contain" src={task.cover} alt={task.title} />
                  </div>
                </div>
              )}

              {/* Description */}
              <div className="flex items-start gap-3">
                <Icon icon="mdi:file-document-outline" className="text-muted-foreground mt-2 size-5" />
                <div className="flex-1 space-y-1.5">
                  <Label>{t("task.description")}</Label>
                  <Textarea
                    {...register("description")}
                    placeholder={t("task.descriptionPlaceholder")}
                    className="shadow-none focus-visible:ring-1"
                    rows={4}
                  />
                </div>
              </div>
            </div>
          </div>

          {/* Footer */}
          <div className="border-border shrink-0 border-t px-5 py-3">
            <div className="flex justify-between">
              <Button type="button" variant="destructive" size="sm" onClick={handleDelete} className="gap-1.5">
                <Trash2 className="size-3.5" />
                <span className="max-md:hidden">{t("task.delete")}</span>
              </Button>
              <div className="flex gap-2">
                <Button type="button" variant="outline" size="sm" onClick={onClose}>
                  {t("task.cancel")}
                </Button>
                <Button type="submit" size="sm">
                  {t("task.updateTask")}
                </Button>
              </div>
            </div>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
