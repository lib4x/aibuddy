import type { BadgeOption, FieldDef, SelectOption } from "@aibuddy/common";

/**
 * Convention-based i18n lookup helpers for kanban fields / options.
 *
 * Caller MUST scope the t function to the `kanban` namespace via
 * `useTranslation("kanban")` — keys here are namespace-relative (no
 * `kanban.` prefix), matching the rest of this codebase's convention.
 *
 * Lookup paths (relative to the kanban namespace):
 *   fields.{field.key}                          → "Status" / "状态"
 *   options.{field.key}.{option.value}          → "HIGH" / "高"
 *
 * The template's English `label` strings serve as `defaultValue` fallbacks —
 * partial translation is safe; missing keys fall back to the bundled English
 * strings.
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
