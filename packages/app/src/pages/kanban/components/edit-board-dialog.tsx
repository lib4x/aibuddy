import { useEffect, useMemo, useState } from "react";
import { closestCenter, DndContext, PointerSensor, useSensor, useSensors, type DragEndEvent } from "@dnd-kit/core";
import { arrayMove, SortableContext, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { EllipsisVertical, GripVertical, Plus, Trash2 } from "lucide-react";
import { useTranslation } from "react-i18next";

import type { FieldDef, KanbanBoard, SelectOption } from "@aibuddy/common";

import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useUpdateBoard } from "@/hooks/queries/use-kanban";

import { fieldDotStyle } from "../colors";
import { optionLabel } from "../i18n-helpers";
import { DEFAULT_STAGE_ICON } from "../stage-icons";
import { ColorPicker } from "./color-picker";
import { StageIconPicker } from "./stage-icon-picker";

interface EditBoardDialogProps {
  board: KanbanBoard;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

/**
 * Schema editor for the column field's options ("stages"). Three-section
 * layout (header / body / sticky footer) so the action bar stays in view
 * while scrolling long stage lists. Input fields use ghost styling — no
 * border until focused, so the form reads as content rather than a stack
 * of input frames.
 *
 * v1 scope (intentional cuts so the surface area stays small):
 * - Only the column field's options are editable. Other fields' labels /
 *   options are not edited here; users still get them from the template.
 * - The column field itself cannot be swapped — `columnFieldKey` stays put.
 * - Removing a stage is rejected by the server when existing cards reference
 *   its value; the dialog surfaces the resulting conflict error verbatim.
 */
export function EditBoardDialog({ board, open, onOpenChange }: EditBoardDialogProps) {
  const { t } = useTranslation("kanban");
  const updateBoard = useUpdateBoard();

  const columnField = useMemo(
    () => board.fields.find((f) => f.key === board.columnFieldKey),
    [board.fields, board.columnFieldKey],
  );

  // Editor inputs show LOCALIZED labels (zh user sees "已发 offer", not the
  // template's English fallback "Offered"), matching `add-board-dialog.tsx`.
  const resolveStages = (): SelectOption[] =>
    columnField && columnField.type === "single_select"
      ? columnField.options.map((opt) => ({ ...opt, label: optionLabel(board.columnFieldKey, opt, t) }))
      : [];

  const [name, setName] = useState(board.name);
  const [stages, setStages] = useState<SelectOption[]>(resolveStages);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setName(board.name);
      setStages(resolveStages());
      setError(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, board, columnField, t]);

  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 4 } }));

  const handleDragEnd = (event: DragEndEvent) => {
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    setStages((items) => {
      const oldIndex = items.findIndex((s) => s.value === active.id);
      const newIndex = items.findIndex((s) => s.value === over.id);
      if (oldIndex < 0 || newIndex < 0) return items;
      return arrayMove(items, oldIndex, newIndex);
    });
  };

  const updateStage = (index: number, patch: Partial<SelectOption>) => {
    setStages((items) => items.map((s, i) => (i === index ? { ...s, ...patch } : s)));
  };

  const removeStage = (index: number) => {
    setStages((items) => items.filter((_, i) => i !== index));
  };

  const addStage = () => {
    const baseValue = `stage_${Date.now().toString(36)}`;
    setStages((items) => [
      ...items,
      { value: baseValue, label: t("editStages.newStageDefaultLabel"), icon: DEFAULT_STAGE_ICON, color: "muted" },
    ]);
  };

  const handleSave = () => {
    if (!columnField || columnField.type !== "single_select") return;

    // Revert un-edited localized labels back to the persisted English value
    // before saving. `resolveStages` initialized each stage's label to its
    // localized form (so the input reads "线索" in zh, not "Lead"). If the
    // user didn't actually type into the label input, writing "线索" into the
    // DB would needlessly diverge the board from its template — flipping
    // `templateKey` to null and breaking `boardDisplayName`'s i18n fallback.
    const persistedOptions = stages.map((stage) => {
      const original = columnField.options.find((o) => o.value === stage.value);
      if (!original) return stage; // user-added stage, no original
      const localizedAtOpen = optionLabel(board.columnFieldKey, original, t);
      const labelUntouched = stage.label === localizedAtOpen;
      return labelUntouched ? { ...stage, label: original.label } : stage;
    });

    const nextFields: FieldDef[] = board.fields.map((f) =>
      f.key === board.columnFieldKey && f.type === "single_select" ? { ...f, options: persistedOptions } : f,
    );

    setError(null);
    updateBoard.mutate(
      { boardId: board.id, input: { name: name.trim(), fields: nextFields } },
      {
        onSuccess: () => onOpenChange(false),
        onError: (err: unknown) => {
          const msg = err instanceof Error ? err.message : String(err);
          setError(msg);
        },
      },
    );
  };

  const canSave =
    !!name.trim() && stages.length > 0 && stages.every((s) => s.label.trim().length > 0) && !updateBoard.isPending;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className={cn(
          "flex max-h-[85vh] flex-col gap-0 overflow-hidden rounded-2xl border-0 p-0 shadow-2xl sm:max-w-md",
          "[&>button]:top-5 [&>button]:right-5 [&>button]:opacity-40 [&>button:hover]:opacity-100",
        )}
      >
        {/* ── Header ── */}
        <div className="shrink-0 px-6 pt-6 pb-2">
          <DialogTitle className="text-base font-semibold">{t("editBoard.title")}</DialogTitle>
        </div>

        {/* ── Body (scrollable) ── */}
        <div className="flex-1 scrollbar-thin space-y-6 overflow-y-auto px-6 py-4">
          {/* Board name */}
          <section className="space-y-1.5">
            <SectionLabel>{t("editBoard.boardName")}</SectionLabel>
            <input
              id="board-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={t("editBoard.boardNamePlaceholder")}
              className={cn(
                "w-full bg-transparent text-base font-medium",
                "-mx-2 rounded-md border border-transparent px-2 py-1.5",
                "placeholder:text-muted-foreground/40",
                "hover:bg-muted/40 focus:bg-background focus:border-input focus-visible:ring-ring/40 focus:outline-none focus-visible:ring-1",
                "transition-colors",
              )}
            />
          </section>

          {/* Stages */}
          <section className="space-y-2">
            <div className="flex items-center justify-between">
              <SectionLabel>
                {t("editStages.title")}
                <span className="text-muted-foreground/50 ml-1.5 font-normal normal-case">({stages.length})</span>
              </SectionLabel>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={addStage}
                className="text-muted-foreground hover:text-foreground -mr-2 h-7 gap-1 text-xs"
              >
                <Plus className="size-3.5" />
                {t("editStages.addStage")}
              </Button>
            </div>

            <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleDragEnd}>
              <SortableContext items={stages.map((s) => s.value)} strategy={verticalListSortingStrategy}>
                <div className="-mx-2 space-y-0.5">
                  {stages.map((stage, index) => (
                    <StageRow
                      key={stage.value}
                      stage={stage}
                      canDelete={stages.length > 1}
                      onChange={(patch) => updateStage(index, patch)}
                      onRemove={() => removeStage(index)}
                    />
                  ))}
                </div>
              </SortableContext>
            </DndContext>

            {stages.length === 0 && (
              <div className="text-muted-foreground border-muted-foreground/20 rounded-md border border-dashed p-4 text-center text-xs">
                {t("editStages.empty")}
              </div>
            )}
          </section>

          {error && (
            <div className="border-destructive/30 bg-destructive/5 text-destructive rounded-md border p-3 text-xs">
              {error}
            </div>
          )}
        </div>

        {/* ── Footer (sticky) ── */}
        <div className="bg-muted/30 shrink-0 border-t px-6 py-3">
          <div className="flex items-center justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              {t("editBoard.cancel")}
            </Button>
            <Button type="button" onClick={handleSave} disabled={!canSave}>
              {updateBoard.isPending ? t("editBoard.saving") : t("editBoard.updateBoard")}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

// ── Section label (matches EditCardDialog's pattern) ──

function SectionLabel({ children }: { children: React.ReactNode }) {
  return <p className="text-muted-foreground/70 text-2xs font-semibold tracking-[0.08em] uppercase">{children}</p>;
}

// ── Stage row ──

interface StageRowProps {
  stage: SelectOption;
  canDelete: boolean;
  onChange: (patch: Partial<SelectOption>) => void;
  onRemove: () => void;
}

function StageRow({ stage, canDelete, onChange, onRemove }: StageRowProps) {
  const { t } = useTranslation("kanban");
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: stage.value });

  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.6 : 1,
  };

  return (
    <div
      ref={setNodeRef}
      style={style}
      className={cn(
        "group flex items-center gap-2 rounded-md px-2 py-1.5 transition-colors",
        "hover:bg-muted/40",
        isDragging && "bg-muted/60 ring-foreground/10 ring-1",
      )}
    >
      {/* Drag handle — hidden until row hover for less visual noise */}
      <button
        type="button"
        className={cn(
          "text-muted-foreground hover:text-foreground cursor-grab touch-none transition-opacity",
          "opacity-0 group-hover:opacity-100",
          isDragging && "opacity-100",
        )}
        {...attributes}
        {...listeners}
        aria-label={t("editStages.dragHandle")}
      >
        <GripVertical className="size-4" />
      </button>

      {/* Stage color rail — mirrors the board's column cap, so the stack of
          stage rows reads as a vertical spectrum (a live preview of the board).
          Follows `stage.color` as the user edits it via the picker on the right. */}
      <span
        className="min-h-6 w-[3px] shrink-0 self-stretch rounded-full"
        style={fieldDotStyle(stage.color ?? "muted")}
      />

      {/* Icon avatar — tinted with stage color, click opens icon picker */}
      <StageIconPicker value={stage.icon} onChange={(icon) => onChange({ icon })} color={stage.color} />

      {/* Label — ghost input, borderless until focused */}
      <input
        value={stage.label}
        onChange={(e) => onChange({ label: e.target.value })}
        placeholder={t("editStages.labelPlaceholder")}
        className={cn(
          "h-8 min-w-0 flex-1 rounded-md bg-transparent px-2 text-sm",
          "border border-transparent",
          "placeholder:text-muted-foreground/40",
          "hover:bg-muted/40 focus:bg-background focus:border-input focus-visible:ring-ring/40 focus:outline-none focus-visible:ring-1",
          "transition-colors",
        )}
      />

      {/* Color picker — single dot, popover trigger */}
      <ColorPicker value={stage.color} onChange={(color) => onChange({ color })} />

      {/* Kebab menu — Delete lives inside */}
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="text-muted-foreground hover:text-foreground size-7"
            aria-label={t("editStages.moreActions")}
          >
            <EllipsisVertical className="size-4" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem variant="destructive" disabled={!canDelete} onClick={onRemove}>
            <Trash2 className="size-4" />
            <span>{t("editStages.removeStage")}</span>
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}
