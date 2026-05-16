import { useState } from "react";
import { Trash2 } from "lucide-react";
import { useTranslation } from "react-i18next";

import type { FieldDef, FieldValue, KanbanBoard, KanbanCard } from "@zapvol/common";
import { resolveDateBound } from "@zapvol/common";

import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { DatePicker } from "@/components/ui/date-picker";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { useBoardDetail, useRemoveCard, useUpdateCard } from "@/hooks/queries/use-kanban";

import { badgeChipClasses, badgeDotClasses } from "../colors";
import { fieldLabel, optionLabel } from "../i18n-helpers";
import { useKanbanUIStore } from "../store/kanban-store";

export function EditCardDialog() {
  const editingCardId = useKanbanUIStore((s) => s.editingCardId);
  const setEditingCardId = useKanbanUIStore((s) => s.setEditingCardId);
  const activeBoardId = useKanbanUIStore((s) => s.activeBoardId);

  const { data: detail } = useBoardDetail(activeBoardId ?? undefined);
  const updateCard = useUpdateCard();
  const removeCard = useRemoveCard();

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
    />
  );
}

interface EditCardModalProps {
  card: KanbanCard;
  board: KanbanBoard;
  onClose: () => void;
  onSave: (input: { title: string; description: string | null; values: Record<string, FieldValue> }) => void;
  onDelete: () => void;
}

function EditCardModal({ card, board, onClose, onSave, onDelete }: EditCardModalProps) {
  const { t } = useTranslation("kanban");
  const [title, setTitle] = useState(card.title);
  const [description, setDescription] = useState(card.description ?? "");
  const [values, setValues] = useState<Record<string, FieldValue>>({ ...card.values });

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

  return (
    <Dialog open onOpenChange={(v) => !v && onClose()}>
      <DialogContent
        className={cn(
          "flex max-h-[88vh] flex-col gap-0 overflow-hidden rounded-2xl border-0 p-0 shadow-2xl sm:max-w-2xl",
          "[&>button]:top-6 [&>button]:right-6 [&>button]:opacity-40 [&>button:hover]:opacity-100",
        )}
      >
        <DialogTitle className="sr-only">{t("task.editTaskTitle", { title: card.title })}</DialogTitle>

        <form onSubmit={handleSubmit} autoComplete="off" className="flex min-h-0 flex-1 flex-col">
          <div className="shrink-0 px-8 pt-10 pr-14 pb-6">
            <input
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder={t("task.taskTitle")}
              aria-label={t("task.taskTitle")}
              className={cn(
                "placeholder:text-muted-foreground/40 w-full bg-transparent text-3xl leading-tight font-semibold tracking-tight",
                "focus:outline-none",
                "hover:bg-muted/40 focus:bg-muted/60 -mx-2 rounded-md px-2 py-1 transition-colors",
              )}
            />
          </div>

          <div className="scrollbar-thin flex-1 overflow-y-auto px-8 pb-7">
            {/* -mx-3 lets each row's hover bg bleed past the body's content edge. */}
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
          </div>

          <div className="bg-muted/30 shrink-0 px-8 py-4">
            <div className="flex items-center justify-between">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={handleDelete}
                className="text-muted-foreground hover:text-destructive hover:bg-destructive/10 gap-1.5"
              >
                <Trash2 className="size-3.5" />
                <span>{t("task.delete")}</span>
              </Button>
              <div className="flex gap-2">
                <Button type="button" variant="outline" onClick={onClose}>
                  {t("task.cancel")}
                </Button>
                <Button type="submit">{t("task.updateTask")}</Button>
              </div>
            </div>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function SectionLabel({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    <p className={cn("text-muted-foreground/70 text-[11px] font-semibold tracking-[0.08em] uppercase", className)}>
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
    <div className="hover:bg-muted/30 grid grid-cols-[140px_1fr] items-center gap-3 rounded-md px-3 py-1 transition-colors">
      <span className="text-muted-foreground text-sm">{fieldLabel(def, t)}</span>
      <div className="min-w-0">
        <PropertyControl def={def} value={value} onChange={onChange} />
      </div>
    </div>
  );
}

// Shared ghost-style trigger className for borderless inputs / select triggers.
const ghostTrigger = cn(
  "h-8 w-full rounded-md border border-transparent bg-transparent px-2 text-sm shadow-none",
  "placeholder:text-muted-foreground/50",
  "hover:bg-muted/40 focus:bg-background focus:border-input data-[state=open]:bg-background data-[state=open]:border-input focus-visible:ring-1 focus-visible:ring-ring/40 focus:outline-none",
  "transition-colors",
);

function PropertyControl({
  def,
  value,
  onChange,
}: {
  def: FieldDef;
  value: FieldValue;
  onChange: (next: FieldValue) => void;
}) {
  const { t } = useTranslation("kanban");

  switch (def.type) {
    case "text":
      return (
        <input
          value={typeof value === "string" ? value : ""}
          onChange={(e) => onChange(e.target.value || null)}
          maxLength={def.maxLen}
          placeholder="—"
          className={ghostTrigger}
        />
      );

    case "single_select":
    case "badge":
      return <SelectFieldControl def={def} value={value} onChange={onChange} t={t} />;

    case "date":
      return (
        <DatePicker
          value={typeof value === "string" ? new Date(value) : null}
          onChange={(d) => onChange(d ? d.toISOString() : null)}
          variant="ghost"
          minDate={resolveDateBound(def.minDate)}
          maxDate={resolveDateBound(def.maxDate)}
          todayLabel={t("task.today")}
          clearLabel={t("task.clear")}
        />
      );

    case "checkbox":
      return (
        <div className="flex h-8 items-center px-2">
          <Checkbox checked={value === true} onCheckedChange={(v) => onChange(v === true)} className="size-4" />
        </div>
      );

    default:
      return null;
  }
}

/**
 * Unified select rendering for `single_select` and `badge` fields. They differ
 * only in trigger/item adornment (badge: colored dot in trigger + chip in items);
 * shape and behavior are identical.
 */
function SelectFieldControl({
  def,
  value,
  onChange,
  t,
}: {
  def: Extract<FieldDef, { type: "single_select" } | { type: "badge" }>;
  value: FieldValue;
  onChange: (next: FieldValue) => void;
  t: ReturnType<typeof useTranslation>["t"];
}) {
  const stringValue = typeof value === "string" ? value : "";
  // Narrow first so opt's type carries the badge-specific `color` property.
  if (def.type === "badge") {
    const opt = stringValue ? (def.options.find((o) => o.value === stringValue) ?? null) : null;
    return (
      <Select value={stringValue} onValueChange={(v) => onChange(v || null)}>
        <SelectTrigger className={cn(ghostTrigger, !opt && "text-muted-foreground/60")}>
          {opt ? (
            <span className="flex items-center gap-2">
              <span className={cn("size-1.5 rounded-full", badgeDotClasses[opt.color])} />
              <span>{optionLabel(def.key, opt, t)}</span>
            </span>
          ) : (
            <SelectValue placeholder="—" />
          )}
        </SelectTrigger>
        <SelectContent matchTriggerWidth>
          {def.options.map((o) => (
            <SelectItem key={o.value} value={o.value}>
              <span className={cn("inline-block rounded px-2 py-0.5 text-xs", badgeChipClasses[o.color])}>
                {optionLabel(def.key, o, t)}
              </span>
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    );
  }

  const opt = stringValue ? (def.options.find((o) => o.value === stringValue) ?? null) : null;
  return (
    <Select value={stringValue} onValueChange={(v) => onChange(v || null)}>
      <SelectTrigger className={cn(ghostTrigger, !opt && "text-muted-foreground/60")}>
        <SelectValue placeholder="—" />
      </SelectTrigger>
      <SelectContent matchTriggerWidth>
        {def.options.map((o) => (
          <SelectItem key={o.value} value={o.value}>
            {optionLabel(def.key, o, t)}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
