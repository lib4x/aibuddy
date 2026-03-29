import { useEffect } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { Icon } from "@iconify/react";
import { useForm } from "react-hook-form";
import { useTranslation } from "react-i18next";

import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Textarea } from "@/components/ui/textarea";

import { useCreateTask, useKanbanBoards } from "../hooks/use-kanban";
import { useKanbanUIStore } from "../store/kanban-store";
import { addTaskFormSchema, type AddTaskFormValues } from "../types";

interface AddTaskPopoverProps {
  columnId: string;
  scrollToBottom: () => void;
}

export function AddTaskPopover({ columnId, scrollToBottom }: AddTaskPopoverProps) {
  const { t } = useTranslation("kanban");

  return (
    <div className="py-1.5">
      <Popover>
        <PopoverTrigger asChild>
          <Button variant="ghost" className="w-full gap-2">
            <Icon icon="mdi:plus-circle-outline" className="size-4" />
            <span>{t("task.addNewTask")}</span>
          </Button>
        </PopoverTrigger>
        <PopoverContent
          className="p-2"
          align="start"
          side="top"
          style={{ width: "var(--radix-popover-trigger-width)" }}
        >
          <AddTaskForm columnId={columnId} scrollToBottom={scrollToBottom} />
        </PopoverContent>
      </Popover>
    </div>
  );
}

function AddTaskForm({ columnId, scrollToBottom }: { columnId: string; scrollToBottom: () => void }) {
  const { t } = useTranslation("kanban");
  const { data: boards } = useKanbanBoards();
  const activeBoardId = useKanbanUIStore((s) => s.activeBoardId);
  const currentBoard = boards?.find((b) => b.id === activeBoardId) ?? boards?.[0] ?? null;

  const createTaskMutation = useCreateTask();

  const {
    register,
    handleSubmit,
    formState: { errors },
    setFocus,
    reset,
  } = useForm<AddTaskFormValues>({
    resolver: zodResolver(addTaskFormSchema),
    defaultValues: { title: "" },
  });

  useEffect(() => {
    setFocus("title");
  }, [setFocus]);

  const onSubmit = (data: AddTaskFormValues) => {
    if (currentBoard) {
      createTaskMutation.mutate({ boardId: currentBoard.id, columnId, input: data });
    }
    reset();
    scrollToBottom();
  };

  return (
    <form onSubmit={handleSubmit(onSubmit)} autoComplete="off">
      <div className="space-y-1.5">
        <Label className="sr-only">{t("task.taskTitle")}</Label>
        <Textarea
          {...register("title")}
          placeholder={t("task.taskTitlePlaceholder")}
          className="resize-none"
          rows={2}
        />
        {errors.title && <p className="text-destructive text-xs">{errors.title.message}</p>}
      </div>
      <div className="mt-2 flex justify-end gap-2">
        <Button type="submit" size="xs">
          {t("task.addTask")}
        </Button>
      </div>
    </form>
  );
}
