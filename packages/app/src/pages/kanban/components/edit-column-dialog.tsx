import { useEffect } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { Controller, useForm } from "react-hook-form";
import { useTranslation } from "react-i18next";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

import { useKanbanBoards, useUpdateColumn } from "../hooks/use-kanban";
import { useKanbanUIStore } from "../store/kanban-store";
import { columnFormSchema, type ColumnFormValues } from "../types";
import { ColorPicker } from "./color-picker";

interface EditColumnDialogProps {
  columnId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function EditColumnDialog({ columnId, open, onOpenChange }: EditColumnDialogProps) {
  const { t } = useTranslation("kanban");
  const updateColumnMutation = useUpdateColumn();

  const { data: boards } = useKanbanBoards();
  const activeBoardId = useKanbanUIStore((s) => s.activeBoardId);
  const currentBoard = boards?.find((b) => b.id === activeBoardId) ?? boards?.[0] ?? null;
  const columnData = currentBoard?.columns.find((c) => c.id === columnId);

  const {
    register,
    handleSubmit,
    formState: { errors },
    control,
    setFocus,
    reset,
  } = useForm<ColumnFormValues>({
    resolver: zodResolver(columnFormSchema),
    defaultValues: {
      name: columnData?.name ?? "",
      color: columnData?.color ?? "primary",
    },
  });

  useEffect(() => {
    if (open) {
      reset({ name: columnData?.name ?? "", color: columnData?.color ?? "primary" });
      setFocus("name");
    }
  }, [open, columnData, reset, setFocus]);

  const onSubmit = (data: ColumnFormValues) => {
    if (currentBoard) {
      updateColumnMutation.mutate({ boardId: currentBoard.id, columnId, updates: data });
    }
    onOpenChange(false);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("editColumn.title")}</DialogTitle>
        </DialogHeader>
        <form onSubmit={handleSubmit(onSubmit)} autoComplete="off" className="space-y-4">
          <div className="space-y-2">
            <Label>{t("editColumn.columnName")}</Label>
            <Input {...register("name")} placeholder={t("editColumn.columnNamePlaceholder")} />
            {errors.name && <p className="text-destructive text-xs">{errors.name.message}</p>}
          </div>

          <Controller
            control={control}
            name="color"
            render={({ field }) => (
              <ColorPicker label={t("task.color")} value={field.value} onChange={field.onChange} />
            )}
          />

          <div className="flex justify-end gap-3">
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              {t("editColumn.cancel")}
            </Button>
            <Button type="submit">{t("editColumn.updateColumn")}</Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
