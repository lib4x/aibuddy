"use client";

import type { CSSProperties, ReactNode } from "react";
import { LayoutGrid, Move, PlusCircle, SquareKanban, SquarePen } from "lucide-react";
import { useTranslation } from "react-i18next";

import type { FieldDef, KanbanBoardSummary, KanbanCard, ToolInlineComponentProps } from "@aibuddy/common";

import { ToolActivityCard, ToolActivityChip, ToolActivityFooter } from "@/components/ai-elements/tool-activity-card";
import { ToolGridBody, ToolGridCell } from "@/components/ai-elements/tool-grid";
import { useBoardDetail } from "@/hooks/queries/use-kanban";
import { fieldDotStyle } from "@/pages/kanban/colors";
import { fieldLabel, optionLabel } from "@/pages/kanban/i18n-helpers";

/**
 * Kanban tool views — all five render `ToolActivityCard` (T2), with ONE grammar
 * per group so the family reads as a coordinated set in the message stream:
 *
 *   reads (list_boards / get_board)
 *     → header = subject (boards count / board name)
 *     → body   = ToolGridBody（前 N 项 cell + 右对齐 count summary）
 *     → 空态也走 grid summary（"0 cards" / "No boards"），不另造 Inbox
 *
 *   writes (create_card / update_card / move_card)
 *     → header = 卡片标题（actionLabel）
 *     → pills  = 涉及的字段，每个一个 ToolActivityChip（move 的目标列也是一个 chip）
 *     → footer = 动词小结（Added / N changed / Moved），统计性元数据归 footer
 *
 * 所有字段都经 `resolveField` 解析成 { label, value, dotStyle }，写工具不再各撸
 * 一套 label/value 布局。读的 grid summary 跟 search 家族（tavily / exa）同款。
 *
 * Vertical-agnostic: 读 board.fields via React Query，用 `fieldLabel` /
 * `optionLabel` / `fieldDotStyle`。新 vertical（Sales / Support）只加 template +
 * i18n keys，这里零改动。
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
  // 统一走 grid + count summary（跟 list_boards 同款）：0 卡时 cells 为空、summary
  // 显示 "0 cards"，不再另造 Inbox 空态——board 存在只是没卡片，count summary 已足够表达。
  const bodyExtra =
    !isLoading && !isError ? (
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
        summary={t("tools.cardCount", { count: cardCount ?? cards.length })}
      />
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
  const chips = isLoading || isError ? [] : fieldChips(fieldEntries, fields, lang, t);

  return (
    <ToolActivityCard
      part={part}
      icon={<PlusCircle className="size-3.5" />}
      tone="neutral"
      actionLabel={cardTitle ?? t("tools.newCard")}
      pills={chips.length > 0 ? chips : undefined}
      // footer 只在有 chip（body 非空）时出现——避免「No result 空态 + footer」自相矛盾。
      footer={chips.length > 0 ? <ToolActivityFooter meta={t("tools.addedCard")} /> : undefined}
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

  // 改动的字段渲染成 chip，跟 create_card 完全同款（不再各撸一套 label/value 列表）。
  const chips = isLoading || isError ? [] : fieldChips(visibleChanged, fields, lang, t);

  return (
    <ToolActivityCard
      part={part}
      icon={<SquarePen className="size-3.5" />}
      tone="neutral"
      actionLabel={cardTitle ?? t("tools.updateCard")}
      pills={chips.length > 0 ? chips : undefined}
      footer={
        chips.length > 0 ? <ToolActivityFooter meta={t("tools.changedFields", { count: changed.length })} /> : undefined
      }
    />
  );
}

// ── kanban_move_card (T2) ──

export function KanbanMoveCardInline({ part }: ToolInlineComponentProps) {
  const { t, i18n } = useTranslation("kanban");
  const input = part.input as { column_value?: string } | undefined;
  const output = part.output as { card?: KanbanCard } | undefined;
  const cardTitle = output?.card?.title;
  const rawColumn = input?.column_value;

  const boardId = output?.card?.boardId;
  const { data: detail } = useBoardDetail(boardId);
  const fields = detail?.board.fields ?? [];
  const columnFieldKey = detail?.board.columnFieldKey;
  const lang = i18n.language || "en";

  const isLoading = part.state === "input-streaming" || part.state === "input-available";
  const isError = part.state === "output-error" || part.state === "output-denied";

  // 目标列 = 一个字段变更，渲染成跟 create / update 同款的 chip（列字段 label + 值 + 色点）。
  const moved =
    !isLoading && !isError && columnFieldKey && rawColumn !== undefined
      ? resolveField(columnFieldKey, rawColumn, fields, lang, t)
      : null;

  return (
    <ToolActivityCard
      part={part}
      icon={<Move className="size-3.5" />}
      tone="neutral"
      actionLabel={cardTitle ?? t("tools.moveCard")}
      pills={moved ? <ToolActivityChip label={moved.label} value={moved.value} dotStyle={moved.dotStyle} /> : undefined}
      // footer 跟着 pill 走（同 create / update）：列解析不出时不显示，避免空态 + footer 矛盾。
      footer={moved ? <ToolActivityFooter meta={t("tools.movedCard")} /> : undefined}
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

/**
 * Map field key/value entries to `ToolActivityChip` nodes — the shared chip
 * grammar for create / update / move. Entries that resolve to null (e.g. an
 * unchecked checkbox) are dropped.
 */
function fieldChips(
  entries: Array<[string, unknown]>,
  fields: FieldDef[],
  lang: string,
  t: ReturnType<typeof useTranslation>["t"],
): ReactNode[] {
  return entries.flatMap(([k, v]) => {
    const r = resolveField(k, v, fields, lang, t);
    if (!r) return [];
    return [<ToolActivityChip key={k} label={r.label} value={r.value} dotStyle={r.dotStyle} />];
  });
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
