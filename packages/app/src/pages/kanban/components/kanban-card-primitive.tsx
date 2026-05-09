import { memo, useMemo } from "react";

import type { FieldDef, KanbanCard } from "@zapvol/common";

import { FieldDisplay, FieldDisplayEmpty } from "./field-display";

/**
 * Visual-only rendering of a card. The sortable wrapper (`KanbanCard`) and
 * the drag overlay both reuse this. Memoized: in a board with many cards,
 * an unrelated typing event in EditCardDialog otherwise re-renders every
 * card (props are referentially stable per card).
 */
export const CardPrimitive = memo(function CardPrimitive({ card, fields }: { card: KanbanCard; fields: FieldDef[] }) {
  const visible = useMemo(
    () =>
      fields
        .map((def) => ({ def, value: card.values[def.key] ?? null }))
        .filter((entry) => entry.value !== null && entry.value !== "" && entry.value !== false),
    [card.values, fields],
  );

  return (
    <div className="flex flex-col gap-2 px-3 py-2.5">
      <div>
        <h3 className="text-foreground line-clamp-2 text-sm leading-snug font-medium">{card.title}</h3>
        {card.description && (
          <p className="text-muted-foreground mt-0.5 line-clamp-1 text-xs">{card.description}</p>
        )}
      </div>

      {visible.length > 0 ? (
        <div className="flex flex-wrap items-center gap-1.5">
          {visible.map(({ def, value }) => (
            <FieldDisplay key={def.key} def={def} value={value} />
          ))}
        </div>
      ) : (
        <FieldDisplayEmpty />
      )}
    </div>
  );
});
