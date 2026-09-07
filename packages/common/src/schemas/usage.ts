import { z } from "zod";

/** Query for `GET /api/usage/summary`. `days` window (default 371 = 53 weeks), `tz` for day bucketing. */
export const usageSummaryQuerySchema = z.object({
  days: z.coerce.number().int().min(1).max(400).optional(),
  tz: z.string().optional(),
});

export type UsageSummaryQuery = z.infer<typeof usageSummaryQuerySchema>;
