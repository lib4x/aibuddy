import { useMemo, useRef } from "react";
import { SortableContext, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { useDroppable } from "@dnd-kit/core";
import { ListChecks } from "lucide-react";
import { useTranslation } from "react-i18next";

import type { FieldDef, KanbanCard as KanbanCardType, SelectOption } from "@zapvol/common";

import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { ScrollAreaShadow } from "@/components/ui/scroll-area-shadow";

import { optionLabel } from "../i18n-helpers";
import { sortableIdFor } from "../sortable-id";
import { AddTaskPopover } from "./add-task-popover";
import { KanbanCard } from "./kanban-card";

interface KanbanColumnProps {
  /** The single_select option that defines this column. */
  option: SelectOption;
  /** Cards whose column-grouping value === option.value. Pre-sorted by position. */
  cards: KanbanCardType[];
  /** All board fields except the column-grouping one — passed down for card rendering. */
  cardFields: FieldDef[];
  /** The board's columnFieldKey — used to look up i18n keys for the column header. */
  columnFieldKey: string;
}

export function KanbanColumn({ option, cards, cardFields, columnFieldKey }: KanbanColumnProps) {
  const { t } = useTranslation("kanban");
  const scrollRef = useRef<HTMLDivElement>(null);

  // Make the entire column a drop target so users can drag into an empty column.
  const { setNodeRef } = useDroppable({
    id: `column-${option.value}`,
    data: { type: "column", columnValue: option.value },
  });

  const scrollToBottom = () => {
    const viewport = scrollRef.current?.querySelector("[data-slot='scroll-area-viewport']");
    viewport?.scrollTo({ top: viewport.scrollHeight, behavior: "smooth" });
  };

  const sortableIds = useMemo(() => cards.map((c) => sortableIdFor(c.id)), [cards]);

  return (
    <div ref={setNodeRef} className="relative flex h-full w-72 shrink-0 flex-col rounded-lg">
      <div className="flex min-w-0 items-center justify-between pb-1">
        <div className="flex min-w-0 flex-1 items-center gap-2">
          <Avatar className="bg-muted size-8 rounded-lg">
            <AvatarFallback className="bg-muted text-muted-foreground rounded-lg">
              <ListChecks className="size-4" />
            </AvatarFallback>
          </Avatar>
          <span className="text-foreground truncate text-base">{optionLabel(columnFieldKey, option, t)}</span>
          <span className="text-muted-foreground text-xs">{cards.length}</span>
        </div>
      </div>

      <ScrollAreaShadow ref={scrollRef} className="flex-1" enableStartShadow={false} scrollBarSize={0}>
        <SortableContext items={sortableIds} strategy={verticalListSortingStrategy}>
          <div className="space-y-2.5 pt-1.5">
            {cards.length > 0 ? (
              cards.map((card) => (
                <KanbanCard
                  key={card.id}
                  card={card}
                  fields={cardFields}
                  sortableId={sortableIdFor(card.id)}
                  columnValue={option.value}
                />
              ))
            ) : (
              <div className="border-muted-foreground/15 flex min-h-24 items-center justify-center rounded-lg border border-dashed">
                <span className="text-muted-foreground/50 text-xs">{t("board.noTasks")}</span>
              </div>
            )}
          </div>
        </SortableContext>
      </ScrollAreaShadow>

      <AddTaskPopover columnValue={option.value} scrollToBottom={scrollToBottom} />
    </div>
  );
}
