import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";

import type { FieldDef, FieldValue } from "@aibuddy/common";

import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { useBoardDetail, useCreateCard } from "@/hooks/queries/use-kanban";

import { fieldLabel } from "../i18n-helpers";
import { useKanbanUIStore } from "../store/kanban-store";
import { PropertyControl } from "./property-control";

interface AddTaskComposerProps {
  /** The single_select option value for this column (e.g. "identified"). */
  columnValue: string;
  /** Dismiss the composer (Cancel button, Escape). */
  onClose: () => void;
  /** Fired after a successful create — the column scrolls the new card into view. */
  onCreated?: () => void;
}

/**
 * Inline "draft card" for quick task creation — expands in place at the bottom
 * of a column rather than in a popover, so it reads as a card being written
 * where it will land. Same surface as a real card (white, rounded) but with a
 * primary-tinted border + lifted shadow to signal edit mode.
 *
 * - Stage context is implicit (the composer lives inside the column), so there
 *   is no "add to X" header.
 * - Enter submits and keeps the composer open with a cleared form for rapid
 *   entry; Shift+Enter is a newline; Escape / Cancel dismisses.
 * - The board's headline fields (currency / contact / first date) are surfaced
 *   inline via the shared `PropertyControl`; boards without them show title only.
 */
export function AddTaskComposer({ columnValue, onClose, onCreated }: AddTaskComposerProps) {
  const { t } = useTranslation("kanban");
  const activeBoardId = useKanbanUIStore((s) => s.activeBoardId);
  const { data: detail } = useBoardDetail(activeBoardId ?? undefined);
  const createCard = useCreateCard();

  const [title, setTitle] = useState("");
  const [values, setValues] = useState<Record<string, FieldValue>>({});

  const board = detail?.board ?? null;

  const keyFields = useMemo(() => {
    if (!board) return [];
    const rest = board.fields.filter((f) => f.key !== board.columnFieldKey);
    const currency = rest.find((f) => f.type === "number" && f.format === "currency");
    const contact = rest.find((f) => f.type === "contact");
    const date = rest.find((f) => f.type === "date");
    return [currency, contact, date].filter((f): f is FieldDef => f !== undefined);
  }, [board]);

  const submit = () => {
    if (!board || !title.trim()) return;
    createCard.mutate(
      {
        boardId: board.id,
        title: title.trim(),
        values: { ...values, [board.columnFieldKey]: columnValue },
      },
      {
        onSuccess: () => {
          // Keep the composer open with a cleared form — rapid successive entry.
          setTitle("");
          setValues({});
          onCreated?.();
        },
        // Never fail silently — a dead server / rejected create would otherwise
        // look like "the button does nothing".
        onError: (err: unknown) => {
          toast.error(t("task.addFailed"), {
            description: err instanceof Error ? err.message : String(err),
          });
        },
      },
    );
  };

  return (
    <div
      className="border-primary/50 bg-card flex flex-col gap-2.5 rounded-xl border p-3 shadow-md"
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.preventDefault();
          onClose();
        }
      }}
    >
      <Textarea
        value={title}
        onChange={(e) => setTitle(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && !e.shiftKey) {
            e.preventDefault();
            submit();
          }
        }}
        placeholder={t("task.taskTitlePlaceholder")}
        className="min-h-[2.5rem] resize-none text-sm leading-snug font-medium"
        autoFocus
      />

      {keyFields.length > 0 && (
        <div className="flex flex-col gap-0.5">
          {keyFields.map((def) => (
            <div key={def.key} className="grid grid-cols-[52px_1fr] items-center gap-2">
              <span className="text-muted-foreground/70 text-2xs font-semibold tracking-[0.06em] uppercase">
                {fieldLabel(def, t)}
              </span>
              <div className="min-w-0">
                <PropertyControl
                  def={def}
                  value={values[def.key] ?? null}
                  onChange={(next) => setValues((prev) => ({ ...prev, [def.key]: next }))}
                />
              </div>
            </div>
          ))}
        </div>
      )}

      <div className="border-border/50 flex items-center justify-end gap-2 border-t pt-2.5">
        <Button type="button" variant="ghost" size="xs" onClick={onClose}>
          {t("task.cancel")}
        </Button>
        <Button type="button" size="xs" disabled={!title.trim()} onClick={submit}>
          {t("task.addTask")}
        </Button>
      </div>
    </div>
  );
}
