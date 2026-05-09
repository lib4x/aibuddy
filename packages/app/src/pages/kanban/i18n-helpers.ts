import type { BadgeOption, BoardTemplate, FieldDef, SelectOption } from "@zapvol/common";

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
