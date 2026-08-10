import {
  BOARD_TEMPLATES,
  getBoardTemplate,
  type BadgeOption,
  type BoardTemplate,
  type FieldDef,
  type KanbanBoard,
  type SelectOption,
} from "@aibuddy/common";

/**
 * Convention-based i18n lookup helpers for kanban templates / fields / options.
 *
 * Caller MUST scope the t function to the `kanban` namespace via
 * `useTranslation("kanban")` — keys here are namespace-relative (no
 * `kanban.` prefix), matching the rest of this codebase's convention.
 *
 * Lookup paths (relative to the kanban namespace):
 *   fields.{field.key}                          → "Status" / "状态"
 *   options.{field.key}.{option.value}          → "HIGH" / "高"
 *   templates.{template.key}.name               → "Candidate Pipeline" / "候选人流水线"
 *   templates.{template.key}.description
 *
 * The template's English `label` / `defaultName` / `description` strings serve
 * as `defaultValue` fallbacks — partial translation is safe; missing keys fall
 * back to the bundled English strings.
 *
 * Backend / agent never see translated labels: tool responses carry the raw
 * `label` field from the template (English), so LLM reasoning isn't affected
 * by the user's UI locale.
 */

type TranslateFn = (key: string, options?: { defaultValue?: string }) => string;

export function fieldLabel(def: FieldDef, t: TranslateFn): string {
  return t(`fields.${def.key}`, { defaultValue: def.label });
}

export function optionLabel(fieldKey: string, option: SelectOption | BadgeOption, t: TranslateFn): string {
  return t(`options.${fieldKey}.${option.value}`, { defaultValue: option.label });
}

export function templateName(tpl: BoardTemplate, t: TranslateFn): string {
  return t(`templates.${tpl.key}.name`, { defaultValue: tpl.defaultName });
}

export function templateDescription(tpl: BoardTemplate, t: TranslateFn): string {
  return t(`templates.${tpl.key}.description`, { defaultValue: tpl.description });
}

/**
 * Board display name with template-default localization.
 *
 * Persisted board names are user content — if the user typed a custom name,
 * that wins regardless of locale. But for boards that still carry a known
 * template's English `defaultName` in DB, re-localize on read so a Chinese
 * user doesn't see "Candidate Pipeline" in their sidebar.
 *
 * Resolution path:
 * 1. Primary: `templateKey` link is intact AND name matches that template's
 *    defaultName → use that template's i18n.
 * 2. Fallback: `templateKey` is null (lost to an earlier service-side flip
 *    that no longer happens, OR to a legitimate field edit), but the name
 *    still matches SOME template's defaultName — scan registry, use match.
 *
 * The string-equality comparison is fragile by design: a user who explicitly
 * renames a board BACK to the English default and expects it to stay
 * English is an edge case acceptable to break.
 */
export function boardDisplayName(board: KanbanBoard, t: TranslateFn): string {
  if (board.templateKey) {
    const tpl = getBoardTemplate(board.templateKey);
    if (tpl && board.name === tpl.defaultName) return templateName(tpl, t);
    return board.name;
  }
  // Fallback scan — find any template whose defaultName matches.
  for (const tpl of Object.values(BOARD_TEMPLATES)) {
    if (board.name === tpl.defaultName) return templateName(tpl, t);
  }
  return board.name;
}
