import { memo, useMemo } from "react";
import dayjs from "dayjs";
import relativeTime from "dayjs/plugin/relativeTime";
import { useTranslation } from "react-i18next";

import type { FieldDef, KanbanCard } from "@aibuddy/common";

import { ContactChip } from "./contact-chip";
import { FieldDisplay } from "./field-display";

dayjs.extend(relativeTime);

/**
 * Visual-only rendering of a card. The sortable wrapper (`KanbanCard`) and
 * the drag overlay both reuse this. Memoized: in a board with many cards,
 * an unrelated typing event in EditCardDialog otherwise re-renders every
 * card (props are referentially stable per card).
 *
 * Layout is a fixed reading order, not a field dump — three fields are
 * *promoted* out of the generic chip flow so the card has hierarchy:
 * - **figure row** — the first `number` (the card's headline metric, e.g.
 *   deal value) as a large figure, with the first `date` chip right-aligned
 *   beside it.
 * - **secondary row** — everything not promoted (text / badge / select /
 *   checkbox / extra numbers) as a flex-wrap of small chips.
 * - **footer** — the first `contact` (owner) on the left, relative update
 *   time on the right, separated from the body by a hairline.
 *
 * Every band is optional: a board with no number/contact/date degrades to
 * title + chips + timestamp. Promotion is data-driven (by field type), never
 * hard-coded to a template — so HR / Sales / custom boards all read sensibly.
 */
export const CardPrimitive = memo(function CardPrimitive({ card, fields }: { card: KanbanCard; fields: FieldDef[] }) {
  const { t } = useTranslation("kanban");
  const { figure, dateEntry, contact, secondary } = useMemo(() => {
    const visible = fields
      .map((def) => ({ def, value: card.values[def.key] ?? null }))
      .filter((entry) => entry.value !== null && entry.value !== "" && entry.value !== false);

    const figure = visible.find(({ def }) => def.type === "number") ?? null;
    const dateEntry = visible.find(({ def }) => def.type === "date") ?? null;
    const contact = visible.find(({ def }) => def.type === "contact") ?? null;

    const promoted = new Set(
      [figure?.def.key, dateEntry?.def.key, contact?.def.key].filter((k): k is string => typeof k === "string"),
    );
    const secondary = visible.filter(({ def }) => !promoted.has(def.key));
    return { figure, dateEntry, contact, secondary };
  }, [card.values, fields]);

  return (
    <div className="flex flex-col gap-2.5 px-4 py-3.5">
      <div>
        <h3 className="text-foreground line-clamp-2 text-sm leading-snug font-medium">{card.title}</h3>
        {card.description && (
          <p className="text-muted-foreground/80 mt-1.5 line-clamp-2 text-xs leading-relaxed">{card.description}</p>
        )}
      </div>

      {(figure || dateEntry) && (
        <div className="flex items-end justify-between gap-2">
          {figure ? <FieldDisplay def={figure.def} value={figure.value} variant="figure" /> : <span />}
          {dateEntry && <FieldDisplay def={dateEntry.def} value={dateEntry.value} />}
        </div>
      )}

      {secondary.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5">
          {secondary.map(({ def, value }) => (
            <FieldDisplay key={def.key} def={def} value={value} />
          ))}
        </div>
      )}

      <div className="border-border/50 flex items-center justify-between gap-2 border-t pt-2.5">
        {contact ? (
          <ContactChip name={String(contact.value)} className="text-muted-foreground min-w-0 text-xs" />
        ) : (
          <span />
        )}
        <span className="text-muted-foreground/70 text-2xs whitespace-nowrap">
          {t("card.updated", { relative: dayjs(card.updatedAt).fromNow() })}
        </span>
      </div>
    </div>
  );
});
