import { useEffect } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { Controller, useForm } from "react-hook-form";
import { useTranslation } from "react-i18next";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

import { useCreateColumn, useKanbanBoards } from "../hooks/use-kanban";
import { useKanbanUIStore } from "../store/kanban-store";
import { columnFormSchema, type ColumnFormValues } from "../types";
import { ColorPicker } from "./color-picker";

interface AddColumnDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function AddColumnDialog({ open, onOpenChange }: AddColumnDialogProps) {
  const { t } = useTranslation("kanban");
  const { data: boards } = useKanbanBoards();
  const activeBoardId = useKanbanUIStore((s) => s.activeBoardId);
  const currentBoard = boards?.find((b) => b.id === activeBoardId) ?? boards?.[0] ?? null;

  const createColumnMutation = useCreateColumn();

  const {
    register,
    handleSubmit,
    formState: { errors },
    control,
    setFocus,
    reset,
  } = useForm<ColumnFormValues>({
    resolver: zodResolver(columnFormSchema),
    defaultValues: { name: "", color: "primary" },
  });

  useEffect(() => {
    if (open) {
      reset();
      setFocus("name");
    }
  }, [open, reset, setFocus]);

  const onSubmit = (data: ColumnFormValues) => {
    if (currentBoard) {
      createColumnMutation.mutate({ boardId: currentBoard.id, input: data });
    }
    reset();
    onOpenChange(false);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("addColumn.title")}</DialogTitle>
        </DialogHeader>
        <form onSubmit={handleSubmit(onSubmit)} autoComplete="off" className="space-y-4">
          <div className="space-y-2">
            <Label>{t("addColumn.columnName")}</Label>
            <Input {...register("name")} placeholder={t("addColumn.columnNamePlaceholder")} />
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
              {t("addColumn.cancel")}
            </Button>
            <Button type="submit">{t("addColumn.addColumn")}</Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
