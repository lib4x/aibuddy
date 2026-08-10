import { memo } from "react";
import { useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";

import type { FieldDef, KanbanCard as KanbanCardType } from "@aibuddy/common";

import { cn } from "@/lib/utils";

import { useKanbanUIStore } from "../store/kanban-store";
import { CardPrimitive } from "./kanban-card-primitive";

interface KanbanCardProps {
  card: KanbanCardType;
  fields: FieldDef[];
  /** dnd-kit sortable id — must be unique within DndContext. */
  sortableId: string;
  columnValue: string;
}

/**
 * Sortable wrapper around `CardPrimitive`. Click → open edit dialog. Memoized
 * to skip re-rendering all cards on every parent state change (e.g. typing in
 * EditCardDialog) — props are referentially stable per card.
 *
 * Visual: subtle border + shadow defines the card edge against the column's
 * muted bg. Stage color identity lives in the column header (color dot), not
 * on the card itself. Hover lifts shadow + nudges card up 1px. Drag adds a
 * primary ring so the moving card stays visible against destination columns.
 */
export const KanbanCard = memo(function KanbanCard({ card, fields, sortableId, columnValue }: KanbanCardProps) {
  const setEditingCardId = useKanbanUIStore((s) => s.setEditingCardId);

  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: sortableId,
    data: { type: "card", cardId: card.id, columnValue },
  });

  const style = { transform: CSS.Transform.toString(transform), transition };

  return (
    <div
      ref={setNodeRef}
      style={style}
      {...attributes}
      {...listeners}
      data-card-id={card.id}
      onClick={() => !isDragging && setEditingCardId(card.id)}
      role="button"
      className={cn(
        // Hover only changes shadow — no transform/translate (any movement
        // reads as the card "jumping" 1px under the cursor and feels jittery).
        "bg-card border-border/60 cursor-pointer rounded-xl border shadow-sm transition-shadow",
        "hover:shadow-md",
        isDragging && "ring-primary/40 opacity-70 ring-2 ring-offset-1",
      )}
    >
      <CardPrimitive card={card} fields={fields} />
    </div>
  );
});
