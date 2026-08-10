import { z } from "zod";

import { planningModeSchema } from "./task";

const TIME_REGEX = /^([01]\d|2[0-3]):[0-5]\d$/;

export const cronPresetSchema = z.enum(["hourly", "daily", "weekly", "monthly", "interval", "custom"]);

export const cronPresetDataSchema = z.object({
  time: z.string().regex(TIME_REGEX).optional(),
  dayOfWeek: z.number().int().min(0).max(6).optional(),
  dayOfMonth: z.number().int().min(1).max(28).optional(),
  intervalMinutes: z.number().int().positive().optional(),
  minute: z.number().int().min(0).max(59).optional(),
});

export const createScheduleSchema = z.object({
  name: z.string().trim().min(1).max(100),
  prompt: z.string().trim().min(1).max(8000),
  /** Model the fired task runs on — required (the task is the execution carrier). */
  modelSlug: z.string().trim().min(1).max(255),
  /** "platform" for gateway-served models, else the BYOK provider id. */
  modelProvider: z.string().trim().min(1).max(64).default("platform"),
  planningMode: planningModeSchema.optional(),
  projectId: z.uuid().optional(),
  cronExpr: z.string().trim().min(9).max(120),
  cronPreset: cronPresetSchema,
  cronPresetData: cronPresetDataSchema.optional(),
  timezone: z.string().trim().min(1).max(64),
  enabled: z.boolean().default(true),
  failureThreshold: z.number().int().min(1).max(100).nullable().optional(),
  /** kind=continuation requires parentTaskId; user-facing form only ever creates new_task. */
  kind: z.enum(["new_task", "continuation"]).default("new_task"),
  parentTaskId: z.uuid().nullable().optional(),
  runsRemaining: z.number().int().min(1).max(1000).nullable().optional(),
});

export const updateScheduleSchema = createScheduleSchema.partial();

export const toggleScheduleSchema = z.object({
  enabled: z.boolean(),
});

export const previewCronSchema = z.object({
  cronExpr: z.string().trim().min(1).max(120),
  timezone: z.string().trim().min(1).max(64),
  count: z.coerce.number().int().min(1).max(10).default(3),
});

export const scheduleRunsQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(200).default(50),
  offset: z.coerce.number().int().min(0).default(0),
});

export const waitAndResumeInputSchema = z.object({
  delaySeconds: z
    .number()
    .int()
    .min(60, "Minimum delay is 60 seconds (cron resolution).")
    .max(60 * 60 * 24 * 30, "Maximum delay is 30 days."),
  prompt: z
    .string()
    .trim()
    .min(1)
    .max(8000)
    .describe("Continuation prompt — what should the agent do when it wakes up?"),
});

export type CreateScheduleInput = z.infer<typeof createScheduleSchema>;
export type UpdateScheduleInput = z.infer<typeof updateScheduleSchema>;
export type ToggleScheduleInput = z.infer<typeof toggleScheduleSchema>;
export type PreviewCronInput = z.infer<typeof previewCronSchema>;
export type WaitAndResumeInput = z.infer<typeof waitAndResumeInputSchema>;
export type ScheduleRunsQuery = z.infer<typeof scheduleRunsQuerySchema>;
