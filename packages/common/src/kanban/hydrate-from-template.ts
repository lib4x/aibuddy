import type { KanbanBoard } from "../types/kanban";
import { getBoardTemplate } from "./templates";

/**
 * Non-destructive backfill of `icon` / `color` onto a templated board's
 * single_select options from the live `BoardTemplate` registry. Used by the
 * kanban service on the read path so boards created before template defaults
 * gained icons/colors still display the latest visuals — no DB migration
 * required.
 *
 * Rules:
 * - Only boards with a non-null `templateKey` are touched. User-customized
 *   boards (templateKey === null) are returned as-is; if the user has edited
 *   the schema, what they saved is authoritative.
 * - Only fills fields that are currently absent (`opt.icon ?? tplOpt.icon`).
 *   Never overwrites a value the user already picked.
 * - Lookup is by `field.key` + `option.value` — extra options the user might
 *   have appended to a templated board still flow through unchanged.
 *
 * Pure on (board, registry); no IO. Safe to call repeatedly.
 */
export function hydrateBoardFromTemplate(board: KanbanBoard): KanbanBoard {
  if (!board.templateKey) return board;
  const template = getBoardTemplate(board.templateKey);
  if (!template) return board;

  let boardChanged = false;
  const fields = board.fields.map((field) => {
    const tplField = template.fields.find((f) => f.key === field.key);
    if (!tplField || field.type !== "single_select" || tplField.type !== "single_select") {
      return field;
    }

    let optionsChanged = false;
    const options = field.options.map((opt) => {
      const tplOpt = tplField.options.find((o) => o.value === opt.value);
      if (!tplOpt) return opt;

      const icon = opt.icon ?? tplOpt.icon;
      const color = opt.color ?? tplOpt.color;
      if (icon === opt.icon && color === opt.color) return opt;

      optionsChanged = true;
      return { ...opt, icon, color };
    });

    if (!optionsChanged) return field;
    boardChanged = true;
    return { ...field, options };
  });

  return boardChanged ? { ...board, fields } : board;
}
