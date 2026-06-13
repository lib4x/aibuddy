import { z } from "zod";

import { PREFERENCES_NOTES_MAX } from "../types/preferences";

/** Validates a Preferences payload at the API boundary (settings + per-conversation). */
export const preferencesSchema = z.object({
  language: z.enum(["auto", "zh", "en"]),
  tone: z.enum(["professional", "friendly", "concise", "direct"]),
  structure: z.enum(["conclusion", "detailed", "bullets"]),
  emoji: z.boolean(),
  notes: z.string().max(PREFERENCES_NOTES_MAX),
});
