"use client";

import type { CSSProperties } from "react";
import { ArrowRight, Inbox, LayoutGrid, Move, PlusCircle, SquareKanban, SquarePen } from "lucide-react";
import { useTranslation } from "react-i18next";

import type { FieldDef, KanbanBoardSummary, KanbanCard, ToolInlineComponentProps } from "@zapvol/common";

import { ToolActivityCard, ToolActivityChip, ToolActivityFooter } from "@/components/ai-elements/tool-activity-card";
import { ToolGridBody, ToolGridCell } from "@/components/ai-elements/tool-grid";
import { useBoardDetail } from "@/hooks/queries/use-kanban";
import { fieldDotStyle } from "@/pages/kanban/colors";
import { fieldLabel, optionLabel } from "@/pages/kanban/i18n-helpers";

/**
 * Kanban tool views.
 *
 * Tier mapping (see `tool-activity-card.tsx` for the contract):
 *   - kanban_list_boards / kanban_get_board → T2 (activity card with grid preview)
 *   - kanban_create_card / update_card / move_card → T2 (activity card)
 *
 * 两个 read 工具都是 T2：返回结构化 payload（boards / cards），用 ToolGridBody
 * 预览前 N 项 + summary 行展示总数。zero-payload 的 T1 不适合这里。
 *
 * Vertical-agnostic: chip rendering reads board.fields via React Query and
 * uses `fieldLabel` / `optionLabel` / `fieldDotStyle`. New verticals (Sales /
 * Support) plug in with template + i18n keys, no changes here.
 */

// ── kanban_list_boards (T2) ──

export function KanbanListBoardsInline({ part }: ToolInlineComponentProps) {
  const { t } = useTranslation("kanban");
  const output = part.output as { boards?: KanbanBoardSummary[]; count?: number } | undefined;
  const boards = output?.boards ?? [];
  const count = output?.count ?? boards.length;
  const visible = boards.slice(0, 4);

  const isLoading = part.state === "input-streaming" || part.state === "input-available";
  const isError = part.state === "output-error" || part.state === "output-denied";

  const bodyExtra =
    !isLoading && !isError && boards.length > 0 ? (
      <ToolGridBody
        cells={visible.map((b) => (
          <ToolGridCell
            key={b.id}
            icon={<SquareKanban className="text-muted-foreground/60 size-3.5" />}
            title={b.name}
          />
        ))}
        summary={
          isError
            ? t("tools.error", { message: errorMessage(part) })
            : count > 0
              ? t("tools.boardsCount", { count })
              : t("tools.noBoards", { defaultValue: "No boards" })
        }
      />
    ) : undefined;

  return (
    <ToolActivityCard
      part={part}
      icon={<LayoutGrid className="size-3.5" />}
      tone="neutral"
      actionLabel={t("tools.listBoards")}
      bodyExtra={bodyExtra}
    />
  );
}

// ── kanban_get_board (T2) ──

export function KanbanGetBoardInline({ part }: ToolInlineComponentProps) {
  const { t } = useTranslation("kanban");
  const input = part.input as { board_id?: string } | undefined;
  const output = part.output as { board?: { name?: string }; cards?: KanbanCard[] } | undefined;
  const boardName = output?.board?.name;
  const cards = output?.cards ?? [];
  const cardCount = output?.cards?.length;

  // Board detail（fields + columnFieldKey）用来把每张卡的 column 值映射到 status 色点；
  // boardId 优先取 input 参数，fallback 取首张卡的 boardId（cards 非空时一定有）。
  const boardId = input?.board_id ?? cards[0]?.boardId;
  const { data: detail } = useBoardDetail(boardId);
  const fields = detail?.board.fields ?? [];
  const columnFieldKey = detail?.board.columnFieldKey;

  const isLoading = part.state === "input-streaming" || part.state === "input-available";
  const isError = part.state === "output-error" || part.state === "output-denied";

  const visible = cards.slice(0, 4);
  const bodyExtra =
    !isLoading && !isError ? (
      cards.length > 0 ? (
        <ToolGridBody
          cells={visible.map((c) => (
            <ToolGridCell
              key={c.id}
              icon={
                <span
                  className="bg-muted-foreground/30 size-1.5 shrink-0 rounded-full"
                  style={statusDotStyle(c, fields, columnFieldKey)}
                />
              }
              title={c.title}
            />
          ))}
          summary={cardCount != null ? t("tools.cardCount", { count: cardCount }) : undefined}
        />
      ) : (
        // 空板：跟系统 inline empty 同款 icon + 文本布局，但语义上是"0 cards"而非"no result"——
        // tool 成功返回、board 存在、只是没卡片，是有效结果。
        <div className="flex items-center justify-center gap-1.5 py-0.5">
          <Inbox className="text-muted-foreground/40 size-3.5" strokeWidth={1.5} />
          <span className="text-muted-foreground/60 text-xs">{t("tools.cardCount", { count: 0 })}</span>
        </div>
      )
    ) : undefined;

  return (
    <ToolActivityCard
      part={part}
      icon={<SquareKanban className="size-3.5" />}
      tone="neutral"
      // Board 名（subject）放 header，跟 KanbanCreateCardInline 用 cardTitle 做 actionLabel 同款模式；
      // header icon (SquareKanban) 跟 route-config 里 Kanban 导航同款，承担"a board"的视觉锚点。
      actionLabel={boardName || t("tools.getBoard")}
      bodyExtra={bodyExtra}
    />
  );
}

/**
 * Inline-style version of stage-color dot. Returns undefined when there's
 * no badge field / no match — caller's `bg-muted-foreground/30` fallback
 * className shows through. See `fieldDotStyle` rationale in kanban/colors.ts.
 */
function statusDotStyle(
  card: KanbanCard,
  fields: FieldDef[],
  columnFieldKey: string | undefined,
): CSSProperties | undefined {
  if (!columnFieldKey) return undefined;
  const value = card.values?.[columnFieldKey];
  if (typeof value !== "string") return undefined;
  const def = fields.find((f) => f.key === columnFieldKey);
  if (!def || def.type !== "badge") return undefined;
  const opt = def.options.find((o) => o.value === value);
  return opt ? fieldDotStyle(opt.color) : undefined;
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

  const fieldEntries = pickFieldEntries(output?.card?.values ?? input?.values, detail?.board.columnFieldKey, 5);

  const bodyExtra =
    !isLoading && !isError && fieldEntries.length > 0 ? (
      <div>
        <div className="flex flex-wrap items-center gap-1">
          {fieldEntries.map(([k, v]) => {
            const r = resolveField(k, v, fields, lang, t);
            if (!r) return null;
            return <ToolActivityChip key={k} label={r.label} value={r.value} dotStyle={r.dotStyle} />;
          })}
        </div>
        <p className="text-muted-foreground/70 text-2xs mt-2 text-right leading-snug">
          {isError ? t("tools.error", { message: errorMessage(part) }) : t("tools.addedCard")}
        </p>
      </div>
    ) : undefined;

  return (
    <ToolActivityCard
      part={part}
      icon={<PlusCircle className="size-3.5" />}
      tone="neutral"
      actionLabel={cardTitle ?? t("tools.newCard")}
      bodyExtra={bodyExtra}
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
  const visibleChanged = changed.slice(0, 4);

  const boardId = output?.card?.boardId;
  const { data: detail } = useBoardDetail(boardId);
  const fields = detail?.board.fields ?? [];
  const lang = i18n.language || "en";

  const isLoading = part.state === "input-streaming" || part.state === "input-available";
  const isError = part.state === "output-error" || part.state === "output-denied";

  const bodyExtra =
    !isLoading && !isError && changed.length > 0 ? (
      <div className="space-y-0.5">
        {visibleChanged.map(([k, v]) => {
          const r = resolveField(k, v, fields, lang, t);
          if (!r) return null;
          return (
            <div key={k} className="flex items-baseline gap-2 text-xs leading-snug">
              {r.dotStyle && (
                <span className="size-1.5 shrink-0 self-center rounded-full" style={r.dotStyle} aria-hidden />
              )}
              <span className="text-muted-foreground/80 text-2xs shrink-0">{r.label}</span>
              <span className="text-foreground/90 min-w-0 flex-1 truncate font-medium">{r.value ?? "—"}</span>
            </div>
          );
        })}
      </div>
    ) : undefined;

  // Footer metadata — "N fields changed" 是统计性元数据，比内容差异一级，搬进 footer
  // 是更准确的 typographic 层级（之前挤在 bodyExtra 尾巴上是凑合）。
  const footer =
    !isLoading && !isError && changed.length > 0 ? (
      <ToolActivityFooter meta={t("tools.changedFields", { count: changed.length })} />
    ) : undefined;

  return (
    <ToolActivityCard
      part={part}
      icon={<SquarePen className="size-3.5" />}
      tone="neutral"
      actionLabel={cardTitle ?? t("tools.updateCard")}
      bodyExtra={bodyExtra}
      footer={footer}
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

  const bodyExtra =
    !isLoading && !isError ? (
      <p className="text-muted-foreground/70 text-2xs flex items-center justify-end gap-1.5 leading-snug">
        <ArrowRight className="size-3" />
        <span className="text-foreground/85 font-medium">{columnLabel ?? t("tools.movedCard")}</span>
      </p>
    ) : undefined;

  return (
    <ToolActivityCard
      part={part}
      icon={<Move className="size-3.5" />}
      tone="neutral"
      actionLabel={cardTitle ?? t("tools.moveCard")}
      bodyExtra={bodyExtra}
    />
  );
}

// ── Helpers ──

/**
 * Resolve a typed-field key/value into display-ready bits:
 * { label, value, dotStyle }. Falls back to raw key/value when board.fields
 * isn't in cache yet.
 */
function resolveField(
  fieldKey: string,
  value: unknown,
  fields: FieldDef[],
  lang: string,
  t: ReturnType<typeof useTranslation>["t"],
): { label: string; value: string | undefined; dotStyle?: CSSProperties } | null {
  const def = fields.find((f) => f.key === fieldKey);
  if (!def) return { label: fieldKey, value: String(value) };
  const label = fieldLabel(def, t);

  switch (def.type) {
    case "text":
      return { label, value: typeof value === "string" ? value : String(value) };
    case "single_select": {
      if (typeof value !== "string") return { label, value: String(value) };
      const opt = def.options.find((o) => o.value === value);
      return { label, value: opt ? optionLabel(def.key, opt, t) : value };
    }
    case "badge": {
      if (typeof value !== "string") return { label, value: String(value) };
      const opt = def.options.find((o) => o.value === value);
      return {
        label,
        value: opt ? optionLabel(def.key, opt, t) : value,
        dotStyle: opt ? fieldDotStyle(opt.color) : undefined,
      };
    }
    case "date": {
      if (typeof value !== "string") return { label, value: String(value) };
      const d = new Date(value);
      if (isNaN(d.getTime())) return { label, value };
      const display = new Intl.DateTimeFormat(lang, { month: "short", day: "numeric" }).format(d);
      return { label, value: display };
    }
    case "checkbox":
      return value ? { label, value: undefined } : null;
    default:
      return { label: fieldKey, value: String(value) };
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

function pickFieldEntries(
  values: Record<string, unknown> | undefined,
  columnFieldKey: string | undefined,
  cap: number,
): Array<[string, unknown]> {
  if (!values) return [];
  return Object.entries(values)
    .filter(([k, v]) => k !== columnFieldKey && v !== null && v !== "" && v !== false && v !== undefined)
    .slice(0, cap);
}
