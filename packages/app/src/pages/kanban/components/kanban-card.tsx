import { useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";

import { cn } from "@/lib/utils";

import { useKanbanUIStore } from "../store/kanban-store";
import type { Column, Task } from "../types";
import { CardPrimitive } from "./kanban-card-primitive";

interface KanbanCardProps {
  data: Task;
  columnData: Column;
}

export function KanbanCard({ data, columnData }: KanbanCardProps) {
  const setEditingTaskId = useKanbanUIStore((s) => s.setEditingTaskId);

  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: data.id,
    data: { type: "card", columnId: columnData.id },
  });

  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
  };

  return (
    <div
      ref={setNodeRef}
      style={style}
      {...attributes}
      {...listeners}
      data-task-id={data.id}
      onClick={() => !isDragging && setEditingTaskId(data.id)}
      role="button"
      className={cn("cursor-pointer rounded-lg border shadow-xs", "bg-card border-border", isDragging && "opacity-50")}
    >
      <CardPrimitive data={data} />
    </div>
  );
}
