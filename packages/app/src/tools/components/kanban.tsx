"use client";

import { ArrowRight, FilePlus, LayoutGrid, Move, SquarePen } from "lucide-react";
import { useTranslation } from "react-i18next";

import type { FieldDef, KanbanBoardSummary, KanbanCard } from "@zapvol/common";
import type { ToolInlineComponentProps } from "@zapvol/common";

import { ToolActivityCard, ToolActivityChip } from "@/components/ai-elements/tool-activity-card";
import { ToolCompactRow } from "@/components/ai-elements/tool-compact-row";
import { useBoardDetail } from "@/hooks/queries/use-kanban";
import { badgeDotClasses } from "@/pages/kanban/colors";
import { fieldLabel, optionLabel } from "@/pages/kanban/i18n-helpers";

/**
 * Kanban tool views.
 *
 * Tier mapping (see `tool-activity-card.tsx` for the contract):
 *   - kanban_list_boards / kanban_get_board → T1 (compact row)
 *   - kanban_create_card / update_card / move_card → T2 (activity card)
 *
 * Vertical-agnostic: chip rendering reads board.fields via React Query and
 * uses `fieldLabel` / `optionLabel` / `badgeDotClasses`. New verticals (Sales /
 * Support) plug in with template + i18n keys, no changes here.
 */

// ── kanban_list_boards (T2) ──

export function KanbanListBoardsInline({ part }: ToolInlineComponentProps) {
  const { t } = useTranslation("kanban");
  const output = part.output as { boards?: KanbanBoardSummary[]; count?: number } | undefined;
  const boards = output?.boards ?? [];
  const count = output?.count ?? boards.length;

  const isLoading = part.state === "input-streaming" || part.state === "input-available";
  const isError = part.state === "output-error" || part.state === "output-denied";

  const secondary = isError
    ? t("tools.error", { message: errorMessage(part) })
    : isLoading
      ? t("tools.loadingBoards")
      : count > 0
        ? t("tools.boardsCount", { count })
        : t("tools.noBoards", { defaultValue: "No boards" });

  return (
    <ToolActivityCard
      part={part}
      icon={<LayoutGrid className="size-3.5" />}
      tone="primary"
      actionLabel={t("tools.listBoards")}
      secondary={secondary}
      pills={
        !isLoading && !isError && boards.length > 0
          ? boards.slice(0, 4).map((b) => <ToolActivityChip key={b.id} label={b.name} />)
          : undefined
      }
    />
  );
}

// ── kanban_get_board (T1) ──

export function KanbanGetBoardInline({ part }: ToolInlineComponentProps) {
  const { t } = useTranslation("kanban");
  const output = part.output as { board?: { name?: string }; cards?: KanbanCard[] } | undefined;
  const cardCount = output?.cards?.length;

  return (
    <ToolCompactRow
      part={part}
      icon={<LayoutGrid className="size-3" />}
      iconColor="text-primary"
      primary={output?.board?.name ?? t("tools.getBoard")}
      secondary={cardCount != null ? t("tools.cardCount", { count: cardCount }) : undefined}
    />
  );
}

// ── kanban_create_card (T2) ──

export function KanbanCreateCardInline({ part }: ToolInlineComponentProps) {
  const { t, i18n } = useTranslation("kanban");
  const input = part.input as { board_id?: string; title?: string; values?: Record<string, unknown> } | undefined;
  const output = part.output as { card?: KanbanCard } | undefined;
  const cardTitle = output?.card?.title ?? input?.title;

  const boardId = input?.board_id ?? output?.card?.boardId;
  const { data: detail } = useBoardDetail(boardId);
  const fields = detail?.board.fields ?? [];
  const lang = i18n.language || "en";

  const isLoading = part.state === "input-streaming" || part.state === "input-available";
  const isError = part.state === "output-error" || part.state === "output-denied";

  const secondary = isError
    ? t("tools.error", { message: errorMessage(part) })
    : isLoading
      ? t("tools.addingCard")
      : t("tools.addedCard");

  const fieldEntries = pickPillFields(output?.card?.values ?? input?.values, detail?.board.columnFieldKey);

  return (
    <ToolActivityCard
      part={part}
      icon={<FilePlus className="size-3.5" />}
      tone="success"
      actionLabel={t("tools.addCard")}
      primary={cardTitle ?? t("tools.newCard")}
      secondary={secondary}
      pills={
        !isLoading && !isError && fieldEntries.length > 0
          ? fieldEntries.map(([k, v]) => (
              <SmartChip key={k} fieldKey={k} value={v} fields={fields} lang={lang} t={t} />
            ))
          : undefined
      }
    />
  );
}

// ── kanban_update_card (T2) ──

export function KanbanUpdateCardInline({ part }: ToolInlineComponentProps) {
  const { t, i18n } = useTranslation("kanban");
  const input = part.input as { values?: Record<string, unknown> } | undefined;
  const output = part.output as { card?: KanbanCard } | undefined;
  const cardTitle = output?.card?.title;
  const changed = input?.values ? Object.entries(input.values) : [];

  const boardId = output?.card?.boardId;
  const { data: detail } = useBoardDetail(boardId);
  const fields = detail?.board.fields ?? [];
  const lang = i18n.language || "en";

  const isLoading = part.state === "input-streaming" || part.state === "input-available";
  const isError = part.state === "output-error" || part.state === "output-denied";

  const secondary = isError
    ? t("tools.error", { message: errorMessage(part) })
    : isLoading
      ? t("tools.updatingCard")
      : changed.length > 0
        ? t("tools.changedFields", { count: changed.length })
        : t("tools.updatedCard");

  return (
    <ToolActivityCard
      part={part}
      icon={<SquarePen className="size-3.5" />}
      tone="primary"
      actionLabel={t("tools.updateCard")}
      primary={cardTitle ?? t("tools.updateCard")}
      secondary={secondary}
      pills={
        !isLoading && !isError && changed.length > 0
          ? changed
              .slice(0, 6)
              .map(([k, v]) => <SmartChip key={k} fieldKey={k} value={v} fields={fields} lang={lang} t={t} />)
          : undefined
      }
    />
  );
}

// ── kanban_move_card (T2) ──

export function KanbanMoveCardInline({ part }: ToolInlineComponentProps) {
  const { t } = useTranslation("kanban");
  const input = part.input as { column_value?: string } | undefined;
  const output = part.output as { card?: KanbanCard } | undefined;
  const cardTitle = output?.card?.title;
  const rawColumn = input?.column_value;

  const boardId = output?.card?.boardId;
  const { data: detail } = useBoardDetail(boardId);
  const fields = detail?.board.fields ?? [];
  const columnLabel = resolveColumnLabel(rawColumn, fields, detail?.board.columnFieldKey, t);

  const isLoading = part.state === "input-streaming" || part.state === "input-available";
  const isError = part.state === "output-error" || part.state === "output-denied";

  const secondary = isError ? (
    t("tools.error", { message: errorMessage(part) })
  ) : isLoading ? (
    t("tools.movingCard")
  ) : columnLabel ? (
    <span className="inline-flex items-center gap-1">
      <ArrowRight className="size-3" />
      <span className="text-foreground/85 font-medium">{columnLabel}</span>
    </span>
  ) : (
    t("tools.movedCard")
  );

  return (
    <ToolActivityCard
      part={part}
      icon={<Move className="size-3.5" />}
      tone="warning"
      actionLabel={t("tools.moveCard")}
      primary={cardTitle ?? t("tools.moveCard")}
      secondary={secondary}
    />
  );
}

// ── Helpers ──

/**
 * Render a typed-field key/value as a localized chip with optional badge dot.
 * Falls back to raw key/value when board.fields isn't yet in cache.
 */
function SmartChip({
  fieldKey,
  value,
  fields,
  lang,
  t,
}: {
  fieldKey: string;
  value: unknown;
  fields: FieldDef[];
  lang: string;
  t: ReturnType<typeof useTranslation>["t"];
}) {
  const def = fields.find((f) => f.key === fieldKey);
  if (!def) return <ToolActivityChip label={fieldKey} value={String(value)} />;
  const label = fieldLabel(def, t);

  switch (def.type) {
    case "text":
      return <ToolActivityChip label={label} value={typeof value === "string" ? value : String(value)} />;

    case "single_select": {
      if (typeof value !== "string") return <ToolActivityChip label={label} value={String(value)} />;
      const opt = def.options.find((o) => o.value === value);
      return <ToolActivityChip label={label} value={opt ? optionLabel(def.key, opt, t) : value} />;
    }

    case "badge": {
      if (typeof value !== "string") return <ToolActivityChip label={label} value={String(value)} />;
      const opt = def.options.find((o) => o.value === value);
      return (
        <ToolActivityChip
          label={label}
          value={opt ? optionLabel(def.key, opt, t) : value}
          dotColor={opt ? badgeDotClasses[opt.color] : undefined}
        />
      );
    }

    case "date": {
      if (typeof value !== "string") return <ToolActivityChip label={label} value={String(value)} />;
      const d = new Date(value);
      if (isNaN(d.getTime())) return <ToolActivityChip label={label} value={value} />;
      const display = new Intl.DateTimeFormat(lang, { month: "short", day: "numeric" }).format(d);
      return <ToolActivityChip label={label} value={display} />;
    }

    case "checkbox":
      return value ? <ToolActivityChip label={label} /> : null;

    default:
      return <ToolActivityChip label={fieldKey} value={String(value)} />;
  }
}

function resolveColumnLabel(
  columnValue: string | undefined,
  fields: FieldDef[],
  columnFieldKey: string | undefined,
  t: ReturnType<typeof useTranslation>["t"],
): string | undefined {
  if (!columnValue || !columnFieldKey) return columnValue;
  const def = fields.find((f) => f.key === columnFieldKey);
  if (!def || def.type !== "single_select") return columnValue;
  const opt = def.options.find((o) => o.value === columnValue);
  return opt ? optionLabel(def.key, opt, t) : columnValue;
}

function errorMessage(part: ToolInlineComponentProps["part"]): string {
  return String((part as unknown as { errorText?: string }).errorText ?? "—");
}

function pickPillFields(
  values: Record<string, unknown> | undefined,
  columnFieldKey: string | undefined,
): Array<[string, unknown]> {
  if (!values) return [];
  return Object.entries(values)
    .filter(([k, v]) => k !== columnFieldKey && v !== null && v !== "" && v !== false && v !== undefined)
    .slice(0, 4);
}
