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

import { useCreateBoard } from "../hooks/use-kanban";
import { useKanbanUIStore } from "../store/kanban-store";
import { addBoardFormSchema, type AddBoardFormValues } from "../types";
import { ColorPicker } from "./color-picker";

interface AddBoardDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function AddBoardDialog({ open, onOpenChange }: AddBoardDialogProps) {
  const { t } = useTranslation("kanban");
  const createBoardMutation = useCreateBoard();
  const setActiveBoardId = useKanbanUIStore((s) => s.setActiveBoardId);

  const {
    register,
    handleSubmit,
    formState: { errors },
    control,
    setFocus,
    reset,
  } = useForm<AddBoardFormValues>({
    resolver: zodResolver(addBoardFormSchema),
    defaultValues: {
      name: "",
      columns: [
        { name: "In Progress", color: "primary" },
        { name: "Done", color: "success" },
      ],
      isPrivate: false,
    },
  });

  const { fields, append, remove } = useFieldArray({ control, name: "columns" });

  useEffect(() => {
    if (open) {
      reset();
      setFocus("name");
    }
  }, [open, reset, setFocus]);

  const onSubmit = (data: AddBoardFormValues) => {
    createBoardMutation.mutate(data, {
      onSuccess: (newBoard) => {
        setActiveBoardId(newBoard.id);
      },
    });
    onOpenChange(false);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("addBoard.title")}</DialogTitle>
        </DialogHeader>
        <form onSubmit={handleSubmit(onSubmit)} autoComplete="off" className="space-y-4">
          <div className="space-y-2">
            <Label>{t("addBoard.boardName")}</Label>
            <Input {...register("name")} placeholder={t("addBoard.boardNamePlaceholder")} />
            {errors.name && <p className="text-destructive text-xs">{errors.name.message}</p>}
          </div>

          <div className="space-y-3">
            {fields.map((item, index) => (
              <div key={item.id}>
                <div className="space-y-2">
                  <Label>{t("addBoard.columnName")}</Label>
                  <Input {...register(`columns.${index}.name`)} placeholder={t("addBoard.columnNamePlaceholder")} />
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
              {t("addBoard.addColumn")}
            </Button>
          </div>

          <div className="flex items-center gap-2">
            <Switch {...register("isPrivate")} id="isPrivate" />
            <Label htmlFor="isPrivate">{t("addBoard.privateBoard")}</Label>
          </div>

          <div className="flex justify-end gap-3">
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              {t("addBoard.cancel")}
            </Button>
            <Button type="submit">{t("addBoard.createBoard")}</Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
