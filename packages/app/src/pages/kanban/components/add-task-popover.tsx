import { useEffect, useState, type ReactElement } from "react";
import { useTranslation } from "react-i18next";

import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Textarea } from "@/components/ui/textarea";
import { useBoardDetail, useCreateCard } from "@/hooks/queries/use-kanban";

import { useKanbanUIStore } from "../store/kanban-store";

interface AddTaskPopoverProps {
  /** The single_select option value for this column (e.g. "identified"). */
  columnValue: string;
  scrollToBottom?: () => void;
  /**
   * The trigger element — caller controls visual (an icon button in the
   * column header, a wide ghost button at column bottom, etc). The popover
   * anchors to whatever you pass.
   */
  children: ReactElement;
}

export function AddTaskPopover({ columnValue, scrollToBottom, children }: AddTaskPopoverProps) {
  const [open, setOpen] = useState(false);

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>{children}</PopoverTrigger>
      <PopoverContent className="w-72 p-2" align="end" side="bottom">
        <AddTaskForm columnValue={columnValue} scrollToBottom={scrollToBottom} onClose={() => setOpen(false)} />
      </PopoverContent>
    </Popover>
  );
}

function AddTaskForm({
  columnValue,
  scrollToBottom,
  onClose,
}: {
  columnValue: string;
  scrollToBottom?: () => void;
  onClose: () => void;
}) {
  const { t } = useTranslation("kanban");
  const activeBoardId = useKanbanUIStore((s) => s.activeBoardId);
  const { data: detail } = useBoardDetail(activeBoardId ?? undefined);
  const createCard = useCreateCard();
  const [title, setTitle] = useState("");

  useEffect(() => setTitle(""), []);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!detail || !title.trim()) return;
    createCard.mutate(
      {
        boardId: detail.board.id,
        title: title.trim(),
        values: { [detail.board.columnFieldKey]: columnValue },
      },
      {
        onSuccess: () => {
          setTitle("");
          scrollToBottom?.();
          onClose();
        },
      },
    );
  };

  return (
    <form onSubmit={handleSubmit} autoComplete="off">
      <div className="space-y-1.5">
        <Label className="sr-only">{t("task.taskTitle")}</Label>
        <Textarea
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder={t("task.taskTitlePlaceholder")}
          className="resize-none"
          rows={2}
          autoFocus
        />
      </div>
      <div className="mt-2 flex justify-end gap-2">
        <Button type="submit" size="xs" disabled={!title.trim()}>
          {t("task.addTask")}
        </Button>
      </div>
    </form>
  );
}
