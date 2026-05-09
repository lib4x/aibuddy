/**
 * Generic kanban primitives.
 *
 * A board carries a typed field schema (`fields`); each card stores typed
 * values keyed by `FieldDef.key`. One field is designated the column-grouping
 * field (`columnFieldKey`) — kanban view groups cards by that field's value.
 *
 * Domain content (HR Candidate Pipeline, Sales Deal Pipeline, ...) ships as
 * a `BoardTemplate` — a pre-configured `fields` + `columnFieldKey` pair.
 * Templates live under `kanban/templates/`. This file is mechanism only.
 */

// ── Field schema ──

export type FieldType = "text" | "single_select" | "badge" | "date" | "checkbox";

export type FieldColor = "primary" | "success" | "warning" | "destructive" | "muted";

export interface SelectOption {
  /** Stable machine value stored in card.values. Never localized. */
  value: string;
  /** Human label shown on the card. May be localized later. */
  label: string;
}

export interface BadgeOption extends SelectOption {
  color: FieldColor;
}

interface FieldDefBase {
  key: string;
  label: string;
}

export type FieldDef =
  | (FieldDefBase & { type: "text"; maxLen?: number })
  | (FieldDefBase & { type: "single_select"; options: SelectOption[] })
  | (FieldDefBase & { type: "badge"; options: BadgeOption[] })
  | (FieldDefBase & {
      type: "date";
      /** Earliest selectable date. ISO 8601 string or the literal `"today"`. Resolved via `resolveDateBound`. */
      minDate?: string;
      /** Latest selectable date. ISO 8601 string or the literal `"today"`. */
      maxDate?: string;
    })
  | (FieldDefBase & { type: "checkbox" });

/** All values a typed field can hold. `null` means "cleared / not set". */
export type FieldValue = string | number | boolean | null;

// ── Card / Board ──

export interface KanbanCard {
  id: string;
  boardId: string;
  /** Card title. Displayed prominently; not part of `values` because every card has it. */
  title: string;
  description: string | null;
  /** Typed values keyed by FieldDef.key. Validated against board.fields server-side. */
  values: Record<string, FieldValue>;
  /** Sort key within a column (ascending). Integer for v1; lexorank later. */
  position: number;
  createdAt: string;
  updatedAt: string;
}

export interface KanbanBoard {
  id: string;
  ownerId: string;
  name: string;
  /** Identifies the source template ("hr.candidate_pipeline", ...). null = user-customized. */
  templateKey: string | null;
  fields: FieldDef[];
  /** Field key whose value determines the kanban column. MUST reference a single_select field. */
  columnFieldKey: string;
  createdAt: string;
  updatedAt: string;
}

/** Board with all its cards inlined — the GET /api/kanban/boards/:id response shape. */
export interface KanbanBoardDetail {
  board: KanbanBoard;
  cards: KanbanCard[];
}

/** Board summary returned by GET /api/kanban/boards (no cards). */
export type KanbanBoardSummary = KanbanBoard;

// ── Templates ──

export interface BoardTemplate {
  /** Stable id used as `KanbanBoard.templateKey`. Convention: "{vertical}.{name}". */
  key: string;
  /** Default board name when applied; user can rename after. */
  defaultName: string;
  /** One-line description for the template picker. */
  description: string;
  fields: FieldDef[];
  columnFieldKey: string;
}
