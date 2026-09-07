import { pgTable, timestamp, varchar } from "drizzle-orm/pg-core";

/**
 * Global app settings — a SINGLE row (id = "singleton"), deployment-wide (not per-user). Holds the
 * defaults a server-created task binds (see AppSettings): the default model as slug + provider (NOT
 * an FK, so it works for platform `"platform"` AND BYOK) + the default planning mode. Append columns
 * here for future global config.
 */
export const appSetting = pgTable("app_setting", {
  id: varchar("id", { length: 20 }).primaryKey().default("singleton"),
  defaultModelSlug: varchar("default_model_slug", { length: 100 }),
  defaultModelProvider: varchar("default_model_provider", { length: 50 }),
  defaultPlanningMode: varchar("default_planning_mode", { length: 20 }).notNull().default("metronome"),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
});
