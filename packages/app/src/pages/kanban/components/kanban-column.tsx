import { useMemo, useRef } from "react";
import { useDroppable } from "@dnd-kit/core";
import { SortableContext, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { Plus } from "lucide-react";
import { useTranslation } from "react-i18next";

import type { FieldDef, KanbanCard as KanbanCardType, SelectOption } from "@zapvol/common";

import { Button } from "@/components/ui/button";
import { ScrollAreaShadow } from "@/components/ui/scroll-area-shadow";

import { fieldDotStyle } from "../colors";
import { optionLabel } from "../i18n-helpers";
import { sortableIdFor } from "../sortable-id";
import { resolveStageIcon } from "../stage-icons";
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

/**
 * Pipeline-column layout: the column itself is a soft-tinted container
 * (`bg-muted/40`), cards sit inside as white surfaces with subtle shadow
 * — Trello / Linear convention. Stage identity propagates via the small
 * color dot in the header + the card's left accent strip, NOT via column
 * background tint (column bg stays neutral so cards read consistently
 * regardless of stage; tinted columns get visually chaotic across 8 stages).
 *
 * Header (flat):
 * - Count chip (small rounded-full pill)
 * - Stage color dot + stage icon
 * - Stage label
 * - Right side: `+` → AddTaskPopover
 *
 * No column-level kebab dropdown yet — when concrete actions land
 * (sort / clear / archive), add a DropdownMenu next to `+`.
 */
export function KanbanColumn({ option, cards, cardFields, columnFieldKey }: KanbanColumnProps) {
  const { t } = useTranslation("kanban");
  const scrollRef = useRef<HTMLDivElement>(null);

  // Whole column as drop target so empty columns still accept drops.
  const { setNodeRef } = useDroppable({
    id: `column-${option.value}`,
    data: { type: "column", columnValue: option.value },
  });

  const scrollToTop = () => {
    const viewport = scrollRef.current?.querySelector("[data-slot='scroll-area-viewport']");
    viewport?.scrollTo({ top: 0, behavior: "smooth" });
  };

  const sortableIds = useMemo(() => cards.map((c) => sortableIdFor(c.id)), [cards]);
  const Icon = resolveStageIcon(option.icon);
  const stageColor = option.color ?? "muted";

  return (
    <div ref={setNodeRef} className="bg-muted/40 flex h-full w-72 shrink-0 flex-col rounded-2xl p-3">
      {/* ── Header (inside container, no own bg) ── */}
      <div className="flex items-center gap-2 px-1 pb-3">
        <span className="bg-background/80 text-muted-foreground text-2xs inline-flex h-6 min-w-6 items-center justify-center rounded-full px-2 font-semibold">
          {cards.length}
        </span>

        <span className="ring-foreground/10 size-2 rounded-full ring-1" style={fieldDotStyle(stageColor)} />

        <Icon className="text-muted-foreground size-3.5 shrink-0" />

        <span className="text-foreground flex-1 truncate text-sm font-medium">
          {optionLabel(columnFieldKey, option, t)}
        </span>

        <AddTaskPopover columnValue={option.value} scrollToBottom={scrollToTop}>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            className="text-muted-foreground hover:text-foreground hover:bg-background/60 size-7"
            aria-label={t("task.addNewTask")}
          >
            <Plus className="size-4" />
          </Button>
        </AddTaskPopover>
      </div>

      {/* ── Card list (white surfaces floating on column bg) ── */}
      {/*
        ScrollAreaShadow's viewport uses `overflow: hidden`. Cards sit at the
        viewport's exact left/right edges, so a card's box-shadow that spreads
        beyond the card edge gets clipped — only the bottom shadow survives,
        making cards look "left/right shadow incomplete". Adding `px-1` to the
        inner card list reserves 4px breathing room on each side so the full
        ambient shadow renders.
      */}
      <ScrollAreaShadow ref={scrollRef} className="-mr-1 flex-1 pr-1" enableStartShadow={false} scrollBarSize={0}>
        <SortableContext items={sortableIds} strategy={verticalListSortingStrategy}>
          <div className="space-y-2.5 px-1 pb-1">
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
              <div className="border-muted-foreground/25 bg-background/30 flex min-h-24 items-center justify-center rounded-xl border border-dashed">
                <span className="text-muted-foreground/60 text-xs">{t("board.noTasks")}</span>
              </div>
            )}
          </div>
        </SortableContext>
      </ScrollAreaShadow>
    </div>
  );
}
