import { useMemo } from "react";
import type { LucideIcon } from "lucide-react";
import { useTranslation } from "react-i18next";

import type { ToolConfigMeta, ToolGroup } from "@aibuddy/common";
import { TOOL_CONFIG_METAS, TOOL_GROUPS } from "@aibuddy/common";

import { TOOL_ICONS } from "@/tools/tool-icons";

/**
 * Localized + icon-bound view of TOOL_CONFIG_METAS.
 *
 * - `label` / `description` translated via the `tools` namespace, falling back
 *   to the canonical English in @aibuddy/common.
 * - `Icon` resolved from TOOL_ICONS (capability-level lucide-react component).
 *   `assertToolIconsConsistent()` guarantees every key has one at startup.
 *
 * Canonical English + raw icon-name strings stay the SSOT in `@aibuddy/common`;
 * UI surfaces consume this hook so admin / chat panels render in the user's
 * locale with platform-agnostic icon components.
 */
export interface LocalizedToolMeta extends ToolConfigMeta {
  Icon: LucideIcon;
}

export function useToolMetas(): readonly LocalizedToolMeta[] {
  const { t } = useTranslation("tools");

  return useMemo(
    () =>
      TOOL_CONFIG_METAS.map((meta) => {
        const Icon = TOOL_ICONS[meta.icon as keyof typeof TOOL_ICONS];
        return {
          ...meta,
          label: t(`items.${meta.key}.label`, { defaultValue: meta.label }),
          description: t(`items.${meta.key}.description`, { defaultValue: meta.description }),
          Icon,
        };
      }),
    [t],
  );
}

export function useToolGroupLabels(): Record<ToolGroup, string> {
  const { t } = useTranslation("tools");

  return useMemo(
    () =>
      Object.fromEntries(TOOL_GROUPS.map((group) => [group, t(`groups.${group}`, { defaultValue: group })])) as Record<
        ToolGroup,
        string
      >,
    [t],
  );
}

export function useToolMetaMap(): Record<string, LocalizedToolMeta> {
  const metas = useToolMetas();
  return useMemo(() => Object.fromEntries(metas.map((m) => [m.key, m])), [metas]);
}

/**
 * Config keys folded OUT of capability selectors — each is an `alternates` member of some
 * other meta's row (e.g. `planning` folds into the `write_todos` row). Selectors skip
 * rendering these; toggling the owning row moves the whole set together.
 */
export function foldedToolKeys(metas: readonly ToolConfigMeta[]): Set<string> {
  return new Set(metas.flatMap((m) => m.alternates ?? []));
}

/** All config keys a capability row owns — its own key plus any `alternates`. */
export function capabilityKeys(meta: Pick<ToolConfigMeta, "key" | "alternates">): string[] {
  return [meta.key, ...(meta.alternates ?? [])];
}
