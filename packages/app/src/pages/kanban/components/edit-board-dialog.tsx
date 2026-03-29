import { useEffect } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { Trash2 } from "lucide-react";
import { Controller, useFieldArray, useForm } from "react-hook-form";
import { useTranslation } from "react-i18next";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Separator } from "@/components/ui/separator";
import { Switch } from "@/components/ui/switch";

import { useKanbanBoards, useUpdateBoard } from "../hooks/use-kanban";
import { useKanbanUIStore } from "../store/kanban-store";
import { editBoardFormSchema, type EditBoardFormValues } from "../types";
import { ColorPicker } from "./color-picker";

interface EditBoardDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function EditBoardDialog({ open, onOpenChange }: EditBoardDialogProps) {
  const { t } = useTranslation("kanban");
  const updateBoardMutation = useUpdateBoard();

  const { data: boards } = useKanbanBoards();
  const activeBoardId = useKanbanUIStore((s) => s.activeBoardId);
  const currentBoard = boards?.find((b) => b.id === activeBoardId) ?? boards?.[0] ?? null;

  const {
    register,
    handleSubmit,
    formState: { errors },
    control,
    setFocus,
    reset,
  } = useForm<EditBoardFormValues>({
    resolver: zodResolver(editBoardFormSchema),
    defaultValues: {
      name: currentBoard?.name ?? "",
      columns: currentBoard?.columns.map(({ id, name, color }) => ({ id, name, color })) ?? [],
      isPrivate: currentBoard?.isPrivate ?? false,
    },
  });

  const { fields, append, remove } = useFieldArray({ control, name: "columns" });

  useEffect(() => {
    if (open && currentBoard) {
      reset({
        name: currentBoard.name,
        columns: currentBoard.columns.map(({ id, name, color }) => ({ id, name, color })),
        isPrivate: currentBoard.isPrivate,
      });
      setFocus("name");
    }
  }, [open, currentBoard, reset, setFocus]);

  const onSubmit = (data: EditBoardFormValues) => {
    if (currentBoard) {
      updateBoardMutation.mutate({ boardId: currentBoard.id, updates: data });
    }
    onOpenChange(false);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("editBoard.title")}</DialogTitle>
        </DialogHeader>
        <form onSubmit={handleSubmit(onSubmit)} autoComplete="off" className="space-y-4">
          <div className="space-y-2">
            <Label>{t("editBoard.boardName")}</Label>
            <Input {...register("name")} placeholder={t("editBoard.boardNamePlaceholder")} />
            {errors.name && <p className="text-destructive text-xs">{errors.name.message}</p>}
          </div>

          <div className="space-y-3">
            {fields.map((item, index) => (
              <div key={item.id}>
                <div className="space-y-2">
                  <Label>{t("editBoard.columnName")}</Label>
                  <Input {...register(`columns.${index}.name`)} placeholder={t("editBoard.columnNamePlaceholder")} />
                  {errors.columns?.[index]?.name && (
                    <p className="text-destructive text-xs">{errors.columns[index].name?.message}</p>
                  )}
                </div>
                <div className="mt-3 flex items-end justify-between">
                  <Controller
                    control={control}
                    name={`columns.${index}.color`}
                    render={({ field }) => (
                      <ColorPicker label={t("task.color")} value={field.value} onChange={field.onChange} />
                    )}
                  />
                  <Button type="button" variant="destructive" size="icon-sm" onClick={() => remove(index)}>
                    <Trash2 className="size-4" />
                  </Button>
                </div>
                <Separator className="my-4" />
              </div>
            ))}
            <Button
              type="button"
              variant="outline"
              className="w-full"
              onClick={() => append({ name: "", color: "muted" })}
            >
              {t("editBoard.addColumn")}
            </Button>
          </div>

          <div className="flex items-center gap-2">
            <Switch {...register("isPrivate")} id="edit-isPrivate" />
            <Label htmlFor="edit-isPrivate">{t("editBoard.privateBoard")}</Label>
          </div>

          <div className="flex justify-end gap-3">
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              {t("editBoard.cancel")}
            </Button>
            <Button type="submit">{t("editBoard.updateBoard")}</Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
