import type { PlanningMode } from "./task";

/**
 * Global (deployment-wide) app settings — a single row, not per-user. Holds the SYSTEM defaults a
 * server-created task binds when there's no client to pick them (scenario/coach/system tasks), plus
 * room to append future global config. The default model is stored as slug + provider (NOT an FK)
 * so it works uniformly across a platform deployment (`provider: "platform"`) and a BYOK one (the
 * provider is the user's own). A startup detection self-heals `defaultModel*` when unset/dangling.
 */
export interface AppSettings {
  /** Slug of the default model server-created tasks bind. Null until the startup detection sets it. */
  defaultModelSlug: string | null;
  /** Provider of the default model — `"platform"` or a BYOK provider name (e.g. `"anthropic"`). */
  defaultModelProvider: string | null;
  /** Planning mode server-created tasks bind. */
  defaultPlanningMode: PlanningMode;
}
