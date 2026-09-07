import type { AppSettings } from "@aibuddy/common";

/**
 * Data access for the single global {@link AppSettings} row (deployment-wide, not per-user).
 * `get` always resolves — a missing row materializes as defaults (planning = metronome, no model
 * yet); `update` upserts the singleton.
 */
export interface SettingRepository {
  get(): Promise<AppSettings>;
  update(patch: Partial<AppSettings>): Promise<AppSettings>;
}
