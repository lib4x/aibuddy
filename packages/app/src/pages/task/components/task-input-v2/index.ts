/**
 * Task Input v2 — TipTap-based input with atomic `/skill` chips.
 *
 * Drop-in replacement for `./task-input.tsx` (v1). Same Props shape, same
 * onSend contract, same HITL behavior. Difference: chips are real atomic
 * editor nodes (single-backspace delete, arrow-key skip) instead of v1's
 * pixel-mirrored backdrop.
 *
 * The v1 surface (task-input.tsx, agent-input.tsx, skill-slash-picker.tsx,
 * SkillInputOverlay, useInputText store) is untouched — this directory
 * adds new files only. Switch is a single-line import change at the
 * page level.
 */
export { TaskInputV2 } from "./task-input-v2";
export type { TaskInputV2Props } from "./task-input-v2";
