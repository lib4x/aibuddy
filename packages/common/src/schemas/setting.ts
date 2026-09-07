import { z } from "zod";

import { planningModeSchema } from "./task";

/** Admin patch for the global {@link AppSettings} row — all fields optional (partial update). */
export const updateAppSettingsSchema = z.object({
  defaultModelSlug: z.string().nullable().optional(),
  defaultModelProvider: z.string().nullable().optional(),
  defaultPlanningMode: planningModeSchema.optional(),
});

export type UpdateAppSettingsInput = z.infer<typeof updateAppSettingsSchema>;
