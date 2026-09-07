import type { AppSettings, PlanningMode } from "@aibuddy/common";

import type { SettingRepository } from "../repositories/setting-repository";

/** The default model a server-created task binds — a slug + provider (platform or a BYOK provider). */
export interface DefaultModelRef {
  slug: string;
  provider: string;
}

/**
 * Global app settings — the deployment-wide defaults a SERVER-created task binds when there is no
 * client to pick them (scenario / coach / system tasks). The default model is stored as slug +
 * provider so it works for both a platform deployment (`provider: "platform"`) and a BYOK one. A
 * startup detection (host-side) self-heals `defaultModel*` when unset or dangling; this service is
 * pure storage + read helpers.
 */
export interface SettingService {
  getSettings(): Promise<AppSettings>;
  /** The default model to bind on server-created tasks, or null when not configured yet. */
  getDefaultModel(): Promise<DefaultModelRef | null>;
  getDefaultPlanningMode(): Promise<PlanningMode>;
  /** Patch the global settings (e.g. admin sets the default model, or startup detection seeds it). */
  update(patch: Partial<AppSettings>): Promise<AppSettings>;
}

export function createSettingService(repo: SettingRepository): SettingService {
  return {
    async getSettings(): Promise<AppSettings> {
      return repo.get();
    },
    async getDefaultModel(): Promise<DefaultModelRef | null> {
      const s = await repo.get();
      return s.defaultModelSlug && s.defaultModelProvider
        ? { slug: s.defaultModelSlug, provider: s.defaultModelProvider }
        : null;
    },
    async getDefaultPlanningMode(): Promise<PlanningMode> {
      return (await repo.get()).defaultPlanningMode;
    },
    async update(patch: Partial<AppSettings>): Promise<AppSettings> {
      return repo.update(patch);
    },
  };
}
