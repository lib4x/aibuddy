import { useCallback, useMemo, useState } from "react";
import {
  closestCorners,
  DndContext,
  DragOverlay,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragOverEvent,
  type DragStartEvent,
} from "@dnd-kit/core";
import { arrayMove, horizontalListSortingStrategy, SortableContext } from "@dnd-kit/sortable";
import { Icon } from "@iconify/react";
import { useTranslation } from "react-i18next";

import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";

import { useKanbanBoards, useMoveTask, useReorderColumns, useReorderTasks } from "../hooks/use-kanban";
import { useKanbanUIStore } from "../store/kanban-store";
import { colorClasses, type Task } from "../types";
import { AddColumnDialog } from "./add-column-dialog";
import { EditTaskDialog } from "./edit-task-dialog";
import { CardPrimitive } from "./kanban-card-primitive";
import { KanbanColumn } from "./kanban-column";
import { NoBoardsFound } from "./no-boards-found";

export function KanbanBoard() {
  const { t } = useTranslation("kanban");
  const { data: boards } = useKanbanBoards();
  const activeBoardId = useKanbanUIStore((s) => s.activeBoardId);
  const currentBoard = boards?.find((b) => b.id === activeBoardId) ?? boards?.[0] ?? null;

  const reorderColumnsMutation = useReorderColumns();
  const reorderTasksMutation = useReorderTasks();
  const moveTaskMutation = useMoveTask();

  const [activeCard, setActiveCard] = useState<Task | null>(null);
  const [activeColumnName, setActiveColumnName] = useState<string | null>(null);
  const [addColumnOpen, setAddColumnOpen] = useState(false);

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(KeyboardSensor),
  );

  const columnIds = useMemo(() => currentBoard?.columns.map((c) => `column-${c.id}`) ?? [], [currentBoard?.columns]);

  // Find which column contains a given task ID
  const findColumnByTaskId = useCallback(
    (taskId: string) => {
      if (!currentBoard) return null;
      return currentBoard.columns.find((col) => col.tasks.includes(taskId)) ?? null;
    },
    [currentBoard],
  );

  const handleDragStart = useCallback(
    (event: DragStartEvent) => {
      const { active } = event;
      const data = active.data.current;

      if (data?.type === "card" && currentBoard) {
        const task = currentBoard.tasks.find((t) => t.id === active.id);
        if (task) setActiveCard(task);
      } else if (data?.type === "column") {
        const colId = (active.id as string).replace("column-", "");
        const col = currentBoard?.columns.find((c) => c.id === colId);
        if (col) setActiveColumnName(col.name);
      }
    },
    [currentBoard],
  );

  const handleDragOver = useCallback(
    (event: DragOverEvent) => {
      const { active, over } = event;
      if (!over || !currentBoard) return;

      const activeData = active.data.current;
      const overData = over.data.current;

      // Only handle card-to-card or card-to-column dragging
      if (activeData?.type !== "card") return;

      const activeId = active.id as string;
      const overId = over.id as string;

      const activeColumn = findColumnByTaskId(activeId);
      let overColumn: typeof activeColumn = null;

      if (overData?.type === "card") {
        overColumn = findColumnByTaskId(overId);
      } else if (overData?.type === "column") {
        const colId = overId.replace("column-", "");
        overColumn = currentBoard.columns.find((c) => c.id === colId) ?? null;
      }

      if (!activeColumn || !overColumn || activeColumn.id === overColumn.id) return;

      // Moving card to a different column
      let destIndex = 0;

      if (overData?.type === "card") {
        destIndex = overColumn.tasks.indexOf(overId);
        // If dragging below the over item, insert after it
        const isBelowOver = event.delta.y > 0;
        if (isBelowOver) destIndex += 1;
      }

      moveTaskMutation.mutate({
        boardId: currentBoard.id,
        taskId: activeId,
        targetColumnId: overColumn.id,
        position: destIndex,
      });
    },
    [currentBoard, findColumnByTaskId, moveTaskMutation],
  );

  const handleDragEnd = useCallback(
    (event: DragEndEvent) => {
      const { active, over } = event;
      setActiveCard(null);
      setActiveColumnName(null);

      if (!over || !currentBoard) return;

      const activeData = active.data.current;

      // Column reorder
      if (activeData?.type === "column") {
        const activeColId = (active.id as string).replace("column-", "");
        const overColId = (over.id as string).replace("column-", "");
        if (activeColId === overColId) return;

        const oldIndex = currentBoard.columns.findIndex((c) => c.id === activeColId);
        const newIndex = currentBoard.columns.findIndex((c) => c.id === overColId);
        if (oldIndex !== -1 && newIndex !== -1) {
          const newColumnIds = arrayMove(
            currentBoard.columns.map((c) => c.id),
            oldIndex,
            newIndex,
          );
          reorderColumnsMutation.mutate({ boardId: currentBoard.id, columnIds: newColumnIds });
        }
        return;
      }

      // Card reorder within same column
      if (activeData?.type === "card") {
        const activeId = active.id as string;
        const overId = over.id as string;

        const column = findColumnByTaskId(activeId);
        if (!column) return;

        // Check if over is in the same column
        const overInSameColumn = column.tasks.includes(overId);
        if (overInSameColumn && activeId !== overId) {
          const oldIndex = column.tasks.indexOf(activeId);
          const newIndex = column.tasks.indexOf(overId);
          const newTaskIds = arrayMove(column.tasks, oldIndex, newIndex);
          reorderTasksMutation.mutate({ boardId: currentBoard.id, columnId: column.id, taskIds: newTaskIds });
        }
      }
    },
    [currentBoard, findColumnByTaskId, reorderColumnsMutation, reorderTasksMutation],
  );

  if (!currentBoard) {
    return <NoBoardsFound />;
  }

  return (
    <div className="min-h-0 flex-1">
      <DndContext
        sensors={sensors}
        collisionDetection={closestCorners}
        onDragStart={handleDragStart}
        onDragOver={handleDragOver}
        onDragEnd={handleDragEnd}
      >
        <div className="scrollbar-thin flex h-full w-full items-start gap-x-4 overflow-x-auto overflow-y-hidden px-4 pt-4 sm:px-6">
          <SortableContext items={columnIds} strategy={horizontalListSortingStrategy}>
            {currentBoard.columns.map((column) => (
              <KanbanColumn key={column.id} data={column} tasks={currentBoard.tasks} />
            ))}
          </SortableContext>

          <Button variant="outline" className="w-72 shrink-0 gap-2" onClick={() => setAddColumnOpen(true)}>
            <Icon icon="mdi:plus-circle-outline" className="size-4" />
            <span>{t("board.addNewColumn")}</span>
          </Button>
        </div>

        <DragOverlay>
          {activeCard && (
            <div
              className={cn(
                "bg-card w-72 rounded-lg border shadow-lg backdrop-blur-sm",
                activeCard.color !== "muted" && "border-l-[3px]",
                activeCard.color !== "muted" && colorClasses[activeCard.color].border,
              )}
            >
              <CardPrimitive data={activeCard} />
            </div>
          )}
          {activeColumnName && (
            <div className="bg-muted rounded-md px-3 py-1.5 text-sm font-medium shadow-lg">{activeColumnName}</div>
          )}
        </DragOverlay>
      </DndContext>

      <AddColumnDialog open={addColumnOpen} onOpenChange={setAddColumnOpen} />
      <EditTaskDialog />
    </div>
  );
}
