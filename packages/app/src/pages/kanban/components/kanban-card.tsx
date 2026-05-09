import { memo } from "react";
import { useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";

import type { FieldDef, KanbanCard as KanbanCardType } from "@zapvol/common";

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
        "bg-card border-border cursor-pointer rounded-lg border shadow-xs transition-shadow hover:shadow-md",
        isDragging && "opacity-50",
      )}
    >
      <CardPrimitive card={card} fields={fields} />
    </div>
  );
});
