/**
 * Startup detection for the global default model — self-heals the deployment-wide default that
 * server-created scenario / coach / system tasks bind (see SettingService). Runs once at boot, after
 * the model catalog exists. If the default is UNSET, or points at a model that's gone / disabled, it
 * re-picks the default tier's default model (the platform flagship). Admin-set + still-valid values
 * are left untouched (only unset / dangling are healed). Never throws into boot — logs and moves on.
 */
import type { ModelService, SettingService } from "@aibuddy/core";
import { getLogger } from "@aibuddy/logger";

const log = getLogger("app-settings");

async function isUsable(models: ModelService, slug: string, provider: string): Promise<boolean> {
  // A BYOK provider (desktop / user key) can't be cheaply verified here — trust it. A platform model
  // must still exist in the catalog and be enabled.
  if (provider !== "platform") return true;
  try {
    return (await models.getSysModelBySlug(slug)).enabled;
  } catch {
    return false;
  }
}

export async function ensureDefaultModelConfigured(deps: {
  settings: SettingService;
  models: ModelService;
}): Promise<void> {
  const { settings, models } = deps;
  try {
    const current = await settings.getDefaultModel();
    if (current && (await isUsable(models, current.slug, current.provider))) return;

    // Pick the default tier's default model, on the platform. Nothing to pick (no catalog / no tier
    // default) → leave it null; the runtime keeps its own per-tier fallback.
    const tier = await models.getDefaultTier();
    const tierCfg = await models.getTierConfig(tier);
    if (!tierCfg.defaultModelSlug) {
      log.warn("settings.default_model.unresolved", {}, "No default-tier model to seed global default");
      return;
    }
    await settings.update({ defaultModelSlug: tierCfg.defaultModelSlug, defaultModelProvider: "platform" });
    log.info("settings.default_model.healed", { slug: tierCfg.defaultModelSlug, provider: "platform" });
  } catch (err) {
    log.error("settings.default_model.detect_failed", { err }, "Default-model startup detection failed");
  }
}
