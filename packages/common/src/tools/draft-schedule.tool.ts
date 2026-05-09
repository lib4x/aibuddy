/**
 * draft_schedule tool — shared definition.
 *
 * HITL pattern: agent submits a draft, user clicks [创建] in the inline card to
 * actually persist it. The tool itself never writes the DB — the UI calls the
 * existing `POST /api/schedules` after user approval, then sends the result
 * back via `addToolOutput`.
 *
 * Distinct from `wait_and_resume`:
 *   - `wait_and_resume` — pause the CURRENT task within itself (one-shot, in-conversation)
 *   - `draft_schedule`  — propose a NEW recurring trigger that fires NEW tasks
 */

import { z } from "zod";

import { TOOL_NAME_DRAFT_SCHEDULE } from "../ai/constants";
import { cronPresetDataSchema, cronPresetSchema } from "../schemas/schedule";
import type { BaseToolConfig } from "../types/tool";

export const draftScheduleInputSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1)
    .max(100)
    .describe("Short, human-readable name for the schedule (≤100 chars)."),
  prompt: z
    .string()
    .trim()
    .min(1)
    .max(8000)
    .describe(
      "What the scheduled task should do, written as a self-contained instruction. " +
        "Each fire spawns a fresh task with this as the first user message — include all context the agent will need.",
    ),
  cronPreset: cronPresetSchema.describe(
    "Trigger preset. Use 'custom' only if no preset fits; then provide cronExpr instead of cronPresetData.",
  ),
  cronPresetData: cronPresetDataSchema
    .optional()
    .describe(
      "Required for hourly/daily/weekly/monthly/interval. " +
        "Fields: time?='HH:MM', dayOfWeek?=0-6 (Sun=0..Sat=6), dayOfMonth?=1-28, " +
        "intervalMinutes?∈{1,2,3,4,5,6,10,12,15,20,30}, minute?=0-59.",
    ),
  cronExpr: z
    .string()
    .trim()
    .min(9)
    .max(120)
    .optional()
    .describe(
      "Standard 5-field cron (minute hour dayOfMonth month dayOfWeek). Only required when cronPreset='custom'.",
    ),
  timezone: z
    .string()
    .trim()
    .min(1)
    .max(64)
    .describe("IANA timezone, e.g. 'Asia/Shanghai', 'America/New_York', 'UTC'. Ask the user if unknown."),
  agentId: z
    .string()
    .optional()
    .describe(
      "Which agent runs the scheduled task. Optional — if absent, the user picks in the confirmation card.",
    ),
  failureThreshold: z
    .number()
    .int()
    .min(1)
    .max(100)
    .optional()
    .describe("Auto-disable after N consecutive failures. Omit to use system default."),
});

export type DraftScheduleInput = z.infer<typeof draftScheduleInputSchema>;

export type DraftScheduleOutput =
  | { created: true; scheduleId: string }
  | { created: false; reason?: "cancelled" | "deferred_to_manual_edit" };

export const draftScheduleBaseConfig: BaseToolConfig<typeof draftScheduleInputSchema> = {
  name: TOOL_NAME_DRAFT_SCHEDULE,
  inputSchema: draftScheduleInputSchema,
};
