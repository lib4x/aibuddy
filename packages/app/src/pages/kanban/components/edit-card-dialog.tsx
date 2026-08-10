import { useMemo, useState } from "react";
import dayjs from "dayjs";
import relativeTime from "dayjs/plugin/relativeTime";
import { Copy, EllipsisVertical, Trash2 } from "lucide-react";
import { useTranslation } from "react-i18next";

import type { FieldDef, FieldValue, KanbanBoard, KanbanCard } from "@aibuddy/common";

import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";
import { Textarea } from "@/components/ui/textarea";
import { useBoardDetail, useCreateCard, useRemoveCard, useUpdateCard } from "@/hooks/queries/use-kanban";

import { fieldChipStyle } from "../colors";
import { fieldLabel, optionLabel } from "../i18n-helpers";
import { resolveStageIcon } from "../stage-icons";
import { useKanbanUIStore } from "../store/kanban-store";
import { PropertyControl } from "./property-control";

dayjs.extend(relativeTime);

export function EditCardDialog() {
  const editingCardId = useKanbanUIStore((s) => s.editingCardId);
  const setEditingCardId = useKanbanUIStore((s) => s.setEditingCardId);
  const activeBoardId = useKanbanUIStore((s) => s.activeBoardId);

  const { data: detail } = useBoardDetail(activeBoardId ?? undefined);
  const updateCard = useUpdateCard();
  const removeCard = useRemoveCard();
  const createCard = useCreateCard();
  const { t } = useTranslation("kanban");

  const card = detail?.cards.find((c) => c.id === editingCardId) ?? null;
  const board = detail?.board ?? null;
  if (!card || !board) return null;

  // `key={card.id}` remounts the modal on card change so local state resets
  // cleanly — avoids a useEffect that would wipe in-progress edits when a
  // background refetch updates `card.values`.
  return (
    <EditCardModal
      key={card.id}
      card={card}
      board={board}
      onClose={() => setEditingCardId(null)}
      onSave={(input) => updateCard.mutate({ cardId: card.id, input })}
      onDelete={() => removeCard.mutate({ cardId: card.id, boardId: board.id })}
      onDuplicate={() =>
        createCard.mutate({
          boardId: card.boardId,
          title: `${card.title}${t("dialog.duplicateSuffix")}`,
          description: card.description,
          values: { ...card.values },
        })
      }
    />
  );
}

interface EditCardModalProps {
  card: KanbanCard;
  board: KanbanBoard;
  onClose: () => void;
  onSave: (input: { title: string; description: string | null; values: Record<string, FieldValue> }) => void;
  onDelete: () => void;
  onDuplicate: () => void;
}

function EditCardModal({ card, board, onClose, onSave, onDelete, onDuplicate }: EditCardModalProps) {
  const { t } = useTranslation("kanban");
  const [title, setTitle] = useState(card.title);
  const [description, setDescription] = useState(card.description ?? "");
  const [values, setValues] = useState<Record<string, FieldValue>>({ ...card.values });

  // Resolve current column option for the status chip. Lives off the card's
  // committed values, not local `values` state — local edits to the column
  // field shouldn't shift the chip mid-edit until saved.
  const columnOption = useMemo(() => {
    const def = board.fields.find((f) => f.key === board.columnFieldKey);
    if (!def || def.type !== "single_select") return null;
    const currentValue = card.values[board.columnFieldKey];
    if (typeof currentValue !== "string") return null;
    return def.options.find((o) => o.value === currentValue) ?? null;
  }, [board, card.values]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return;
    const changed: Record<string, FieldValue> = {};
    for (const [k, v] of Object.entries(values)) {
      if (v !== (card.values[k] ?? null)) changed[k] = v;
    }
    onSave({ title: title.trim(), description: description.trim() || null, values: changed });
    onClose();
  };

  const handleDelete = () => {
    onDelete();
    onClose();
  };

  const handleDuplicate = () => {
    onDuplicate();
    onClose();
  };

  return (
    <Sheet open modal={false} onOpenChange={(v) => !v && onClose()}>
      <SheetContent
        side="right"
        hideOverlay
        className={cn(
          // overflow-hidden on the sheet container itself — without it, the
          // footer's `bg-muted/30` (and any other child reaching edge-to-edge)
          // paints square corners that escape the parent's `rounded-2xl`,
          // looking like a hard right-angle band at the bottom.
          "bg-background flex flex-col gap-0 overflow-hidden p-0 sm:max-w-lg",
          // Island style: float with 4px gaps on top / right / bottom, fully
          // rounded, shadow-defined edge. `inset-auto` first clears the sheet
          // base's `inset-y-0 right-0`, then individual sides are pinned.
          "inset-auto top-1 right-1 bottom-1 h-auto rounded-xl border-0 shadow-xl",
          // Sheet's built-in close button (XCircle) — push it slightly inward
          // so it doesn't collide with our header's ⋯ dropdown.
          "[&>button]:top-5 [&>button]:right-5 [&>button]:opacity-40 [&>button:hover]:opacity-100",
        )}
      >
        <SheetTitle className="sr-only">{t("task.editTaskTitle", { title: card.title })}</SheetTitle>

        {/* ── Header: status chip + ⋯ dropdown ── */}
        <div className="flex shrink-0 items-center justify-between px-6 pt-4 pr-14 pb-1">
          {columnOption ? (
            <span
              className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium"
              style={fieldChipStyle(columnOption.color ?? "muted")}
            >
              {(() => {
                const Icon = resolveStageIcon(columnOption.icon);
                return <Icon className="size-3" />;
              })()}
              {optionLabel(board.columnFieldKey, columnOption, t)}
            </span>
          ) : (
            <span className="text-muted-foreground text-xs">{t("sidebar.title")}</span>
          )}

          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                className="text-muted-foreground hover:text-foreground -mr-1 size-7 rounded-full"
                aria-label={t("dialog.moreActions")}
              >
                <EllipsisVertical className="size-4" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onClick={handleDuplicate}>
                <Copy className="size-4" />
                <span>{t("dialog.duplicateCard")}</span>
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem variant="destructive" onClick={handleDelete}>
                <Trash2 className="size-4" />
                <span>{t("dialog.deleteCard")}</span>
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>

        <form onSubmit={handleSubmit} autoComplete="off" className="flex min-h-0 flex-1 flex-col">
          {/* ── Title (ghost input, compact) ── */}
          <div className="shrink-0 px-6 pb-3">
            <input
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder={t("task.taskTitle")}
              aria-label={t("task.taskTitle")}
              className={cn(
                "placeholder:text-muted-foreground/40 w-full bg-transparent text-xl leading-tight font-semibold tracking-tight",
                "-mx-2 rounded-md border border-transparent px-2 py-1",
                "focus:outline-none",
                "hover:bg-muted/40 focus:bg-background focus:border-input focus-visible:ring-ring/40 transition-colors focus-visible:ring-1",
              )}
            />
          </div>

          {/* ── Body (scrollable) ── */}
          <div className="flex-1 scrollbar-thin overflow-y-auto px-6 pb-6">
            <SectionLabel>{t("task.properties", { defaultValue: "Properties" })}</SectionLabel>
            <div className="-mx-3 mt-1">
              {board.fields.map((def) => (
                <PropertyRow
                  key={def.key}
                  def={def}
                  value={values[def.key] ?? null}
                  onChange={(next) => setValues((prev) => ({ ...prev, [def.key]: next }))}
                />
              ))}
            </div>

            <SectionLabel className="mt-7">{t("task.description")}</SectionLabel>
            <Textarea
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder={t("task.descriptionPlaceholder")}
              rows={6}
              className="bg-muted/30 hover:bg-muted/50 focus-visible:bg-background focus-visible:border-input mt-2 resize-none border-transparent shadow-none transition-colors"
            />

            <div className="text-muted-foreground/70 mt-6 flex items-center gap-2 text-xs">
              <span>{t("dialog.createdAt", { date: dayjs(card.createdAt).format("MMM D, YYYY") })}</span>
              <span className="opacity-40">·</span>
              <span>{t("dialog.updatedRelative", { relative: dayjs(card.updatedAt).fromNow() })}</span>
            </div>
          </div>

          {/* ── Footer (sticky, compact) ── */}
          <div className="bg-muted/30 shrink-0 border-t px-6 py-2">
            <div className="flex items-center justify-end gap-2">
              <Button type="button" variant="outline" size="sm" onClick={onClose}>
                {t("task.cancel")}
              </Button>
              <Button type="submit" size="sm">
                {t("task.saveChanges")}
              </Button>
            </div>
          </div>
        </form>
      </SheetContent>
    </Sheet>
  );
}

function SectionLabel({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    <p className={cn("text-muted-foreground/70 text-2xs font-semibold tracking-[0.08em] uppercase", className)}>
      {children}
    </p>
  );
}

function PropertyRow({
  def,
  value,
  onChange,
}: {
  def: FieldDef;
  value: FieldValue;
  onChange: (next: FieldValue) => void;
}) {
  const { t } = useTranslation("kanban");
  return (
    <div className="hover:bg-muted/30 grid grid-cols-[100px_1fr] items-center gap-3 rounded-md px-3 py-1.5 transition-colors">
      <span className="text-muted-foreground/70 text-2xs font-semibold tracking-[0.08em] uppercase">
        {fieldLabel(def, t)}
      </span>
      <div className="min-w-0">
        <PropertyControl def={def} value={value} onChange={onChange} />
      </div>
    </div>
  );
}
