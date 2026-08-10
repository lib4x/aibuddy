import { useCallback, useEffect, useMemo, useState } from "react";
import {
  closestCorners,
  DndContext,
  DragOverlay,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragStartEvent,
} from "@dnd-kit/core";
import { useQueryClient } from "@tanstack/react-query";

import type { FieldDef, KanbanBoardDetail, KanbanCard, SelectOption } from "@aibuddy/common";

import { useBoardDetail, useBoardList, useMoveCard } from "@/hooks/queries/use-kanban";

import { cardIdFromSortable } from "../sortable-id";
import { useKanbanUIStore } from "../store/kanban-store";
import { EditCardDialog } from "./edit-card-dialog";
import { CardPrimitive } from "./kanban-card-primitive";
import { KanbanColumn } from "./kanban-column";
import { NoBoardsFound } from "./no-boards-found";

export function KanbanBoard() {
  const { data: boards } = useBoardList();
  const activeBoardId = useKanbanUIStore((s) => s.activeBoardId);
  const setActiveBoardId = useKanbanUIStore((s) => s.setActiveBoardId);

  const resolvedBoardId = useMemo(() => {
    if (activeBoardId && boards?.some((b) => b.id === activeBoardId)) return activeBoardId;
    return boards?.[0]?.id ?? null;
  }, [activeBoardId, boards]);

  // Sync resolved fallback into the store so EditCardDialog + sidebar
  // highlight see the same board after a refresh (zustand isn't persisted).
  useEffect(() => {
    if (resolvedBoardId && resolvedBoardId !== activeBoardId) {
      setActiveBoardId(resolvedBoardId);
    }
  }, [resolvedBoardId, activeBoardId, setActiveBoardId]);

  const { data: detail } = useBoardDetail(resolvedBoardId ?? undefined);
  const moveCard = useMoveCard();
  const queryClient = useQueryClient();

  const [activeDrag, setActiveDrag] = useState<{ card: KanbanCard; fields: FieldDef[] } | null>(null);

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(KeyboardSensor),
  );

  const grouped = useMemo(() => groupCardsByColumn(detail), [detail]);
  // Memoized so KanbanCard's React.memo comparison is stable across parent renders.
  const cardFields = useMemo(
    () => detail?.board.fields.filter((f) => f.key !== detail.board.columnFieldKey) ?? [],
    [detail?.board.fields, detail?.board.columnFieldKey],
  );

  const handleDragStart = useCallback(
    (event: DragStartEvent) => {
      if (!detail) return;
      const cardId = cardIdFromSortable(event.active.id as string);
      const card = detail.cards.find((c) => c.id === cardId);
      if (!card) return;
      const fields = detail.board.fields.filter((f) => f.key !== detail.board.columnFieldKey);
      setActiveDrag({ card, fields });
    },
    [detail],
  );

  const handleDragEnd = useCallback(
    (event: DragEndEvent) => {
      const { active, over } = event;
      setActiveDrag(null);
      if (!over || !detail) return;

      const cardId = cardIdFromSortable(active.id as string);
      const card = detail.cards.find((c) => c.id === cardId);
      if (!card) return;

      const overData = over.data.current;
      const targetColumnValue = resolveDropColumn(overData);
      if (!targetColumnValue) return;

      const sourceColumnValue = (card.values[detail.board.columnFieldKey] as string | null) ?? null;

      let targetPosition: number;
      if (overData?.type === "card" && overData.columnValue === targetColumnValue) {
        const targetCardId = (overData.cardId as string) ?? cardIdFromSortable(over.id as string);
        const colCards = grouped.get(targetColumnValue) ?? [];
        const idx = colCards.findIndex((c) => c.id === targetCardId);
        targetPosition = idx === -1 ? colCards.length : idx;
      } else {
        targetPosition = (grouped.get(targetColumnValue) ?? []).length;
      }

      if (sourceColumnValue === targetColumnValue && card.position === targetPosition) return;

      // Optimistic update — patch cache, roll back + invalidate on error.
      // No invalidate on success: the optimistic patch already reflects the
      // server's intent and the response would just trigger a refetch.
      const queryKey = ["kanban", "board", detail.board.id] as const;
      const snapshot = queryClient.getQueryData<KanbanBoardDetail>(queryKey);
      queryClient.setQueryData<KanbanBoardDetail>(queryKey, (old) =>
        old ? optimisticMoveCard(old, cardId, targetColumnValue, targetPosition) : old,
      );

      moveCard.mutate(
        { cardId, input: { columnValue: targetColumnValue, position: targetPosition } },
        {
          onError: () => {
            if (snapshot) queryClient.setQueryData(queryKey, snapshot);
            void queryClient.invalidateQueries({ queryKey });
          },
        },
      );
    },
    [detail, grouped, moveCard, queryClient],
  );

  if (!boards || boards.length === 0) return <NoBoardsFound />;
  if (!detail) return null;

  const { board } = detail;
  const columnField = board.fields.find((f) => f.key === board.columnFieldKey);
  // Configuration invariant: a board's columnField must be single_select.
  // Failing here means a template seeded wrong — developer-facing, no UI.
  if (!columnField || columnField.type !== "single_select") return null;

  // Column roll-up: sum the board's currency field per column, plus the
  // board-wide max so every column's weight bar shares one scale. Skipped
  // entirely when the board has no currency field (cheap; columns/cards are
  // small, and this only runs after the early returns above).
  const valueField = cardFields.find((f) => f.type === "number" && f.format === "currency");
  const columnSums = new Map<string, number>();
  let columnMax = 0;
  if (valueField) {
    for (const option of columnField.options) {
      const sum = (grouped.get(option.value) ?? []).reduce((acc, card) => {
        const v = card.values[valueField.key];
        return acc + (typeof v === "number" ? v : 0);
      }, 0);
      columnSums.set(option.value, sum);
      if (sum > columnMax) columnMax = sum;
    }
  }

  return (
    <div className="min-h-0 flex-1">
      <DndContext
        sensors={sensors}
        collisionDetection={closestCorners}
        onDragStart={handleDragStart}
        onDragEnd={handleDragEnd}
      >
        <div className="flex h-full w-full scrollbar-thin items-start gap-x-4 overflow-x-auto overflow-y-hidden px-4 pt-4 sm:px-6">
          {columnField.options.map((option: SelectOption) => (
            <KanbanColumn
              key={option.value}
              option={option}
              cards={grouped.get(option.value) ?? []}
              cardFields={cardFields}
              columnFieldKey={board.columnFieldKey}
              agg={valueField ? { sum: columnSums.get(option.value) ?? 0, max: columnMax } : null}
            />
          ))}
        </div>

        <DragOverlay>
          {activeDrag && (
            <div className="bg-card w-72 rounded-xl border shadow-2xl">
              <CardPrimitive card={activeDrag.card} fields={activeDrag.fields} />
            </div>
          )}
        </DragOverlay>
      </DndContext>

      <EditCardDialog />
    </div>
  );
}

function groupCardsByColumn(detail: KanbanBoardDetail | undefined): Map<string, KanbanCard[]> {
  const map = new Map<string, KanbanCard[]>();
  if (!detail) return map;
  const key = detail.board.columnFieldKey;
  for (const card of detail.cards) {
    const colValue = (card.values[key] as string | null) ?? "";
    const arr = map.get(colValue);
    if (arr) arr.push(card);
    else map.set(colValue, [card]);
  }
  for (const arr of map.values()) arr.sort((a, b) => a.position - b.position);
  return map;
}

function resolveDropColumn(overData: Record<string, unknown> | undefined): string | null {
  if (overData?.type === "column") return (overData.columnValue as string) ?? null;
  if (overData?.type === "card") return (overData.columnValue as string) ?? null;
  return null;
}

function optimisticMoveCard(
  detail: KanbanBoardDetail,
  cardId: string,
  targetColumnValue: string,
  targetPosition: number,
): KanbanBoardDetail {
  const key = detail.board.columnFieldKey;
  const moving = detail.cards.find((c) => c.id === cardId);
  if (!moving) return detail;

  const others = detail.cards.filter((c) => c.id !== cardId);
  const targetColumn = others
    .filter((c) => (c.values[key] as string | null) === targetColumnValue)
    .sort((a, b) => a.position - b.position);
  const otherColumns = others.filter((c) => (c.values[key] as string | null) !== targetColumnValue);

  const updatedMoving: KanbanCard = {
    ...moving,
    values: { ...moving.values, [key]: targetColumnValue },
    position: targetPosition,
  };

  const newTargetColumn = [
    ...targetColumn.slice(0, targetPosition).map((c, i) => ({ ...c, position: i })),
    updatedMoving,
    ...targetColumn.slice(targetPosition).map((c, i) => ({ ...c, position: targetPosition + 1 + i })),
  ];

  return { ...detail, cards: [...otherColumns, ...newTargetColumn] };
}
