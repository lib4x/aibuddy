import { memo, useMemo } from "react";
import dayjs from "dayjs";
import relativeTime from "dayjs/plugin/relativeTime";
import { useTranslation } from "react-i18next";

import type { FieldDef, KanbanCard } from "@zapvol/common";

import { FieldDisplay } from "./field-display";

dayjs.extend(relativeTime);

/**
 * Visual-only rendering of a card. The sortable wrapper (`KanbanCard`) and
 * the drag overlay both reuse this. Memoized: in a board with many cards,
 * an unrelated typing event in EditCardDialog otherwise re-renders every
 * card (props are referentially stable per card).
 *
 * Field layout:
 * - `contact` and `number` fields promote to a **primary row** — they read
 *   as the card's key metric (deal value / point person) and deserve
 *   horizontal real estate of their own.
 * - Everything else (text / badge / date / checkbox) flows in the
 *   **secondary row** as a flex-wrap of small chips.
 * - Empty cards just show title + footer — no "no details" placeholder.
 */
export const CardPrimitive = memo(function CardPrimitive({ card, fields }: { card: KanbanCard; fields: FieldDef[] }) {
  const { t } = useTranslation("kanban");
  const { primary, secondary } = useMemo(() => {
    const visible = fields
      .map((def) => ({ def, value: card.values[def.key] ?? null }))
      .filter((entry) => entry.value !== null && entry.value !== "" && entry.value !== false);

    const primary = visible.filter(({ def }) => def.type === "contact" || def.type === "number");
    const secondary = visible.filter(({ def }) => def.type !== "contact" && def.type !== "number");
    return { primary, secondary };
  }, [card.values, fields]);

  return (
    <div className="flex flex-col gap-2.5 px-4 py-3.5">
      <div>
        <h3 className="text-foreground line-clamp-2 text-sm leading-snug font-medium">{card.title}</h3>
        {card.description && (
          <p className="text-muted-foreground/80 mt-1.5 line-clamp-2 text-xs leading-relaxed">{card.description}</p>
        )}
      </div>

      {primary.length > 0 && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          {primary.map(({ def, value }) => (
            <FieldDisplay key={def.key} def={def} value={value} />
          ))}
        </div>
      )}

      {secondary.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5">
          {secondary.map(({ def, value }) => (
            <FieldDisplay key={def.key} def={def} value={value} />
          ))}
        </div>
      )}

      <div className="text-muted-foreground/70 text-2xs">
        {t("card.updated", { relative: dayjs(card.updatedAt).fromNow() })}
      </div>
    </div>
  );
});
