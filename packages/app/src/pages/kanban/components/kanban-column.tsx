import { useEffect, useMemo, useRef, useState } from "react";
import { useDroppable } from "@dnd-kit/core";
import { SortableContext, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { Plus } from "lucide-react";
import { useTranslation } from "react-i18next";

import type { FieldDef, KanbanCard as KanbanCardType, SelectOption } from "@aibuddy/common";

import { ScrollAreaShadow } from "@/components/ui/scroll-area-shadow";

import { fieldDotStyle } from "../colors";
import { optionLabel } from "../i18n-helpers";
import { sortableIdFor } from "../sortable-id";
import { resolveStageIcon } from "../stage-icons";
import { AddTaskComposer } from "./add-task-composer";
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
  /**
   * Currency roll-up for this column's headline metric, in minor units (cents).
   * `sum` = this column's total; `max` = the largest column total on the board
   * (drives the relative-weight bar). Null when the board has no currency
   * field — the header then shows only the count. Computed by `KanbanBoard`
   * so every column shares one board-wide `max`.
   */
  agg?: { sum: number; max: number } | null;
}

/** Compact currency for the column roll-up: 189000 → "$189k", 960 → "$960". */
function formatCurrencyCompact(cents: number): string {
  const dollars = cents / 100;
  if (dollars >= 1000) {
    const k = dollars / 1000;
    return `$${k >= 100 ? Math.round(k) : Number(k.toFixed(1))}k`;
  }
  return `$${Math.round(dollars).toLocaleString("en-US")}`;
}

/**
 * Pipeline-column layout: the column is a soft-tinted container (`bg-muted/40`)
 * with cards floating inside as white surfaces — Trello / Linear convention.
 * Column bg stays neutral (tinting 8 columns gets chaotic); stage identity
 * rides on chromatic accents instead:
 * - a full-width color **cap** across the top, so the row of columns reads
 *   left→right as a progress spectrum,
 * - a color **dot** beside the stage label in the header.
 * Cards themselves carry no stage color — the column already frames them.
 *
 * Column structure (top → bottom):
 * - Cap bar (stage color)
 * - Header: dot + stage icon + label + count pill
 * - Aggregate roll-up: currency total + relative-weight bar (only when the
 *   board has a currency field and this column is non-empty)
 * - Scrollable card list, ending in an inline `AddTaskComposer` (draft card)
 *   when composing, or a full-width "+ new task" trigger otherwise. The trigger
 *   is the sole add entry point (no redundant header `+`).
 *
 * No column-level kebab dropdown yet — when concrete actions land
 * (sort / clear / archive), add a DropdownMenu to the header.
 */
export function KanbanColumn({ option, cards, cardFields, columnFieldKey, agg }: KanbanColumnProps) {
  const { t } = useTranslation("kanban");
  const scrollRef = useRef<HTMLDivElement>(null);
  const [composing, setComposing] = useState(false);

  // Whole column as drop target so empty columns still accept drops.
  const { setNodeRef } = useDroppable({
    id: `column-${option.value}`,
    data: { type: "column", columnValue: option.value },
  });

  const scrollToBottom = () => {
    const viewport = scrollRef.current?.querySelector("[data-slot='scroll-area-viewport']");
    viewport?.scrollTo({ top: viewport.scrollHeight, behavior: "smooth" });
  };

  // Reveal the draft card once it mounts (opened from either the header `+`
  // or the column-bottom trigger).
  useEffect(() => {
    if (composing) scrollToBottom();
  }, [composing]);

  const sortableIds = useMemo(() => cards.map((c) => sortableIdFor(c.id)), [cards]);
  const Icon = resolveStageIcon(option.icon);
  const stageColor = option.color ?? "muted";

  return (
    <div ref={setNodeRef} className="bg-muted/40 flex h-full w-72 shrink-0 flex-col overflow-hidden rounded-2xl">
      {/* Stage color cap — the boards' columns read left→right as a color
          spectrum, so "where does the pipeline sit" scans without reading. */}
      <div className="h-[3px] w-full shrink-0" style={fieldDotStyle(stageColor)} />

      <div className="flex min-h-0 flex-1 flex-col p-3 pt-2.5">
        {/* ── Header ── */}
        <div className="flex items-center gap-2 px-1 pb-2">
          <span className="ring-foreground/10 size-2 rounded-full ring-1" style={fieldDotStyle(stageColor)} />

          <Icon className="text-muted-foreground size-3.5 shrink-0" />

          <span className="text-foreground flex-1 truncate text-sm font-medium">
            {optionLabel(columnFieldKey, option, t)}
          </span>

          <span className="bg-background/80 text-muted-foreground text-2xs inline-flex h-5 min-w-5 items-center justify-center rounded-full px-1.5 font-semibold tabular-nums">
            {cards.length}
          </span>
        </div>

        {/* ── Aggregate roll-up: column weight at a glance ── */}
        {agg && agg.sum > 0 && (
          <div className="flex items-center gap-2 px-1 pb-2.5">
            <span className="text-muted-foreground text-2xs font-semibold tabular-nums">
              {formatCurrencyCompact(agg.sum)}
            </span>
            <span className="bg-background/60 h-[3px] flex-1 overflow-hidden rounded-full">
              <span
                className="block h-full rounded-full"
                style={{
                  ...fieldDotStyle(stageColor),
                  width: `${agg.max > 0 ? Math.round((agg.sum / agg.max) * 100) : 0}%`,
                }}
              />
            </span>
          </div>
        )}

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
            {/* pt-1 alongside px-1/pb-1: give the top edge the same breathing
                room so the first card's / draft card's shadow isn't clipped by
                the viewport's overflow-hidden. */}
            <div className="space-y-2.5 px-1 pt-1 pb-1">
              {cards.map((card) => (
                <KanbanCard
                  key={card.id}
                  card={card}
                  fields={cardFields}
                  sortableId={sortableIdFor(card.id)}
                  columnValue={option.value}
                />
              ))}

              {cards.length === 0 && !composing && (
                <div className="border-muted-foreground/25 bg-background/30 flex min-h-24 items-center justify-center rounded-xl border border-dashed">
                  <span className="text-muted-foreground/60 text-xs">{t("board.noTasks")}</span>
                </div>
              )}

              {/* Draft card expands here at the column bottom; otherwise a
                  full-width trigger sits in its place. */}
              {composing ? (
                <AddTaskComposer
                  columnValue={option.value}
                  onClose={() => setComposing(false)}
                  onCreated={scrollToBottom}
                />
              ) : (
                <button
                  type="button"
                  onClick={() => setComposing(true)}
                  className="text-muted-foreground hover:text-foreground hover:bg-background/60 flex w-full items-center justify-center gap-1.5 rounded-lg py-2 text-xs font-medium transition-colors"
                >
                  <Plus className="size-3.5" />
                  {t("task.addNewTask")}
                </button>
              )}
            </div>
          </SortableContext>
        </ScrollAreaShadow>
      </div>
    </div>
  );
}
