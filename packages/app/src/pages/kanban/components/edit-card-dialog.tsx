import { useEffect, useMemo, useState } from "react";
import dayjs from "dayjs";
import relativeTime from "dayjs/plugin/relativeTime";
import { Copy, EllipsisVertical, Trash2 } from "lucide-react";
import { useTranslation } from "react-i18next";

import type { FieldDef, FieldValue, KanbanBoard, KanbanCard } from "@zapvol/common";
import { resolveDateBound } from "@zapvol/common";

import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { DatePicker } from "@/components/ui/date-picker";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";
import { Textarea } from "@/components/ui/textarea";
import { useBoardDetail, useCreateCard, useRemoveCard, useUpdateCard } from "@/hooks/queries/use-kanban";

import { fieldChipStyle, fieldDotStyle } from "../colors";
import { fieldLabel, optionLabel } from "../i18n-helpers";
import { resolveStageIcon } from "../stage-icons";
import { useKanbanUIStore } from "../store/kanban-store";
import { ContactChip } from "./contact-chip";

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

    case "number":
      return <NumberControl def={def} value={value} onChange={onChange} />;

    case "contact":
      return <ContactControl def={def} value={value} onChange={onChange} />;

    default:
      return null;
  }
}

/**
 * Stateful number input with local text state so users can type intermediate
 * forms like "1." or "-" without the controlled-by-prop pattern forcing
 * re-renders to the parsed integer. On valid parses we propagate the storage
 * integer (cents for currency, the integer itself for plain). External
 * changes to `value` (e.g. card reload) re-sync local text.
 */
function NumberControl({
  def,
  value,
  onChange,
}: {
  def: Extract<FieldDef, { type: "number" }>;
  value: FieldValue;
  onChange: (next: FieldValue) => void;
}) {
  const isCurrency = def.format === "currency";

  const toDisplay = (v: FieldValue): string =>
    typeof v === "number" ? (isCurrency ? (v / 100).toString() : String(v)) : "";

  const [text, setText] = useState(() => toDisplay(value));

  // Re-sync when the prop changes externally (e.g. external form reset).
  // Only resync when our current text doesn't already correspond to the prop
  // — otherwise typing "1." would round-trip to "1" and eat the dot.
  useEffect(() => {
    const expected = toDisplay(value);
    setText((current) => {
      const parsed = parseFloat(current);
      const currentAsStored =
        current.trim() === ""
          ? null
          : !Number.isFinite(parsed)
            ? "INVALID"
            : isCurrency
              ? Math.round(parsed * 100)
              : Math.round(parsed);
      if (currentAsStored === value) return current;
      return expected;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);

  const handleChange = (next: string) => {
    setText(next);
    if (next.trim() === "") {
      onChange(null);
      return;
    }
    const parsed = parseFloat(next);
    if (!Number.isFinite(parsed)) {
      // Intermediate input (e.g. "-"); keep local text, don't propagate.
      return;
    }
    const stored = isCurrency ? Math.round(parsed * 100) : Math.round(parsed);
    onChange(stored);
  };

  return (
    <div className="flex items-center">
      {isCurrency && <span className="text-muted-foreground/60 mr-1 text-sm">$</span>}
      <input
        type="number"
        inputMode={isCurrency ? "decimal" : "numeric"}
        step={isCurrency ? "0.01" : "1"}
        value={text}
        onChange={(e) => handleChange(e.target.value)}
        placeholder="—"
        className={ghostTrigger}
      />
    </div>
  );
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
              <span className="size-1.5 rounded-full" style={fieldDotStyle(opt.color)} />
              <span>{optionLabel(def.key, opt, t)}</span>
            </span>
          ) : (
            <SelectValue placeholder="—" />
          )}
        </SelectTrigger>
        <SelectContent matchTriggerWidth>
          {def.options.map((o) => (
            <SelectItem key={o.value} value={o.value}>
              <span className="inline-block rounded px-2 py-0.5 text-xs" style={fieldChipStyle(o.color)}>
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

/**
 * Person picker for `contact` fields. Popover-driven combobox with avatar +
 * autocomplete from this board's existing values. Free-text entry is always
 * available (the suggestion list is hint, not a hard constraint).
 *
 * Data source for suggestions: distinct values of this same field across all
 * cards on the active board. React Query dedupes the `useBoardDetail` call —
 * the parent dialog already subscribes to the same key, so this is free.
 *
 * Future evolution (without breaking this signature): swap the suggestion
 * source for workspace users / a contacts table by changing how `suggestions`
 * is computed. Storage stays a plain string either way.
 */
function ContactControl({
  def,
  value,
  onChange,
}: {
  def: Extract<FieldDef, { type: "contact" }>;
  value: FieldValue;
  onChange: (next: FieldValue) => void;
}) {
  const { t } = useTranslation("kanban");
  const activeBoardId = useKanbanUIStore((s) => s.activeBoardId);
  const { data: detail } = useBoardDetail(activeBoardId ?? undefined);

  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");

  // Distinct contact names previously entered for this field on this board.
  // Sorted alphabetically; falls back to empty when no cards yet.
  const suggestions = useMemo(() => {
    if (!detail?.cards) return [];
    const seen = new Set<string>();
    for (const c of detail.cards) {
      const v = c.values[def.key];
      if (typeof v === "string" && v.length > 0) seen.add(v);
    }
    return Array.from(seen).sort((a, b) => a.localeCompare(b));
  }, [detail, def.key]);

  const currentName = typeof value === "string" ? value : "";
  const trimmedQuery = query.trim();
  const filtered = trimmedQuery
    ? suggestions.filter((s) => s.toLowerCase().includes(trimmedQuery.toLowerCase()))
    : suggestions;
  const hasExactMatch = filtered.some((s) => s.toLowerCase() === trimmedQuery.toLowerCase());

  const commit = (name: string) => {
    const next = name.trim();
    onChange(next.length > 0 ? next.slice(0, def.maxLen ?? 255) : null);
    setQuery("");
    setOpen(false);
  };

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          className={cn(ghostTrigger, "flex items-center text-left", !currentName && "text-muted-foreground/50")}
        >
          {currentName ? <ContactChip name={currentName} /> : <span>—</span>}
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-64 p-0">
        <div className="border-b p-2">
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && trimmedQuery) {
                e.preventDefault();
                commit(trimmedQuery);
              }
              if (e.key === "Escape") {
                setOpen(false);
              }
            }}
            placeholder={t("contact.searchPlaceholder")}
            autoFocus
            className="placeholder:text-muted-foreground/50 w-full bg-transparent text-sm focus:outline-none"
          />
        </div>
        <div className="max-h-48 overflow-y-auto py-1">
          {filtered.map((name) => (
            <button
              key={name}
              type="button"
              onClick={() => commit(name)}
              className={cn(
                "hover:bg-muted flex w-full items-center px-2 py-1.5 text-left text-sm",
                name === currentName && "bg-primary/5 text-primary",
              )}
            >
              <ContactChip name={name} />
            </button>
          ))}
          {trimmedQuery && !hasExactMatch && (
            <button
              type="button"
              onClick={() => commit(trimmedQuery)}
              className="hover:bg-muted flex w-full items-center gap-2 border-t px-2 py-1.5 text-left text-sm"
            >
              <span className="text-muted-foreground text-2xs uppercase">{t("contact.addNew")}</span>
              <ContactChip name={trimmedQuery} />
            </button>
          )}
          {filtered.length === 0 && !trimmedQuery && (
            <div className="text-muted-foreground p-3 text-center text-xs">{t("contact.emptyHint")}</div>
          )}
        </div>
        {currentName && (
          <div className="border-t p-1">
            <button
              type="button"
              onClick={() => commit("")}
              className="text-muted-foreground hover:text-foreground hover:bg-muted w-full rounded px-2 py-1.5 text-left text-xs"
            >
              {t("contact.clear")}
            </button>
          </div>
        )}
      </PopoverContent>
    </Popover>
  );
}
