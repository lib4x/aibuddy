/**
 * Model-catalog derivation — the single source for "which models can the operator
 * pick, grouped how, gated by which tier". Shared by the composer's model selector
 * (AgentInput) and the schedule model picker so the availability rule (platform /
 * gateway key / direct provider key) and the grouping/sort live in exactly one place.
 *
 * Raw catalog queries stay in `use-model.ts`; this hook is the pure derivation on top.
 */

import { useMemo } from "react";

import { providerMetaMap, type Model, type UserTier } from "@aibuddy/common";

import { useApiKeyList } from "@/hooks/queries/use-api-key";
import { useSubscription } from "@/hooks/queries/use-credit";
import { useModelList, useUserModelList } from "@/hooks/queries/use-model";

export const USER_TIER_ORDER: Record<UserTier, number> = { free: 0, lite: 1, pro: 2, ultra: 3 };

/** Whether the operator's tier can run this model. */
export function isModelAccessible(model: Model, userTier: UserTier): boolean {
  return USER_TIER_ORDER[userTier] >= USER_TIER_ORDER[model.minTier];
}

/**
 * Names are stored "Provider: Model" (e.g. "OpenAI: GPT-5.4"). The provider is
 * already conveyed by the group heading / logo, so the label drops the prefix.
 */
export function modelDisplayName(name: string): string {
  const i = name.indexOf(": ");
  return i >= 0 ? name.slice(i + 2) : name;
}

/** The provider string a task/schedule binds: BYOK models carry their own, else platform. */
export function modelProviderOf(model: Model): string {
  return model.source === "byok" ? model.provider : "platform";
}

/**
 * cmdk row value for a model — the searchable string AND the identity cmdk uses to
 * highlight/scroll the active row on open. Single source so a picker's item `value=`
 * and its content `activeValue` (open-to-selection) can never drift.
 */
export function modelPickerValue(model: Pick<Model, "name" | "provider" | "slug">): string {
  return `${model.name} ${model.provider} ${model.slug}`;
}

export interface SelectableModels {
  /** System catalog + deduped user (BYOK) models. Full catalog — use for lookups
   *  (a bound/locked model still resolves even if its key was later removed). */
  models: Model[];
  /** Models the operator can actually run given configured credentials: platform
   *  (keyless), or backed by a gateway key, or a direct key for a model's provider.
   *  NOT tier-gated — tier is applied per-item via {@link isModelAccessible}. */
  availableModels: Model[];
  /** `availableModels` grouped by provider (BYOK last, then tier, then name). */
  modelGroups: { provider: string; models: Model[] }[];
  userTier: UserTier;
  /** Both catalog queries settled. */
  loaded: boolean;
}

export function useSelectableModels(): SelectableModels {
  const { data: systemModels = [], isPending: systemPending } = useModelList();
  const { data: userModels = [], isPending: userPending } = useUserModelList();
  const { data: apiKeys = [] } = useApiKeyList();
  const { data: subscription } = useSubscription();

  const userTier: UserTier = subscription?.tier ?? "free";
  const loaded = !systemPending && !userPending;

  const models = useMemo(() => {
    const systemSlugs = new Set(systemModels.map((m) => m.slug));
    return [...systemModels, ...userModels.filter((m) => !systemSlugs.has(m.slug))];
  }, [systemModels, userModels]);

  const availableModels = useMemo(() => {
    const keyProviders = new Set(apiKeys.map((k) => k.provider));
    const hasGatewayKey = [...keyProviders].some((p) => providerMetaMap[p]?.compatMode === "gateway");
    return models.filter(
      (m) => m.source === "platform" || hasGatewayKey || m.providers.some((p) => keyProviders.has(p)),
    );
  }, [models, apiKeys]);

  const modelGroups = useMemo(() => {
    const cmp = (a: Model, b: Model) => {
      const providerDiff = a.provider.localeCompare(b.provider);
      if (providerDiff !== 0) return providerDiff;
      const sourceDiff = (a.source === "byok" ? 1 : 0) - (b.source === "byok" ? 1 : 0);
      if (sourceDiff !== 0) return sourceDiff;
      const tierDiff = USER_TIER_ORDER[a.minTier] - USER_TIER_ORDER[b.minTier];
      if (tierDiff !== 0) return tierDiff;
      return a.name.localeCompare(b.name);
    };
    const groups: { provider: string; models: Model[] }[] = [];
    for (const m of [...availableModels].sort(cmp)) {
      const last = groups[groups.length - 1];
      if (last && last.provider === m.provider) last.models.push(m);
      else groups.push({ provider: m.provider, models: [m] });
    }
    return groups;
  }, [availableModels]);

  return { models, availableModels, modelGroups, userTier, loaded };
}
