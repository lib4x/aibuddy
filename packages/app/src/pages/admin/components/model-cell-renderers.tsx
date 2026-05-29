import { Icon } from "@iconify/react";
import { Row } from "@tanstack/react-table";
import { useTranslation } from "react-i18next";

import { formatProviderName } from "@zapvol/common";

import { Badge } from "@/components/ui/badge";
import { Switch } from "@/components/ui/switch";
import { useAdminUpdateModel } from "@/hooks/queries/use-admin";

import type { AdminModel } from "./model-types";

const PROVIDER_ICONS: Record<string, string> = {
  openai: "simple-icons:openai",
  anthropic: "simple-icons:anthropic",
  google: "simple-icons:google",
  meta: "simple-icons:meta",
  mistral: "ri:sparkling-2-fill",
  deepseek: "ri:sparkling-2-fill",
};

const TIER_COLORS: Record<string, string> = {
  lite: "bg-green-100 text-green-800 dark:bg-green-900/40 dark:text-green-300",
  pro: "bg-blue-100 text-blue-800 dark:bg-blue-900/40 dark:text-blue-300",
  ultra: "bg-purple-100 text-purple-800 dark:bg-purple-900/40 dark:text-purple-300",
};

export function NameCell({ row }: { row: Row<AdminModel> }) {
  const model = row.original;
  const providerIcon = PROVIDER_ICONS[model.provider] ?? "mdi:cube-outline";

  return (
    <div className="flex items-center gap-3">
      <div className="bg-muted flex size-9 shrink-0 items-center justify-center rounded-lg">
        <Icon icon={providerIcon} className="size-4.5" />
      </div>
      <div className="min-w-0">
        <p className="truncate text-sm font-medium">{model.name}</p>
        <p className="text-muted-foreground truncate text-xs">{model.slug}</p>
      </div>
    </div>
  );
}

export function ProviderCell({ row }: { row: Row<AdminModel> }) {
  return <span className="text-sm">{formatProviderName(row.original.provider)}</span>;
}

export function TierCell({ row }: { row: Row<AdminModel> }) {
  const tier = row.original.minTier;
  return (
    <Badge variant="secondary" className={TIER_COLORS[tier] ?? ""}>
      {tier.charAt(0).toUpperCase() + tier.slice(1)}
    </Badge>
  );
}

export function ContextCell({ row }: { row: Row<AdminModel> }) {
  const ctx = row.original.contextWindow;
  return <span className="text-sm tabular-nums">{(ctx / 1000).toFixed(0)}K</span>;
}

export function PriceCell({ row }: { row: Row<AdminModel> }) {
  const { inputPrice, outputPrice } = row.original;
  return (
    <span className="text-sm tabular-nums">
      ${inputPrice} / ${outputPrice}
    </span>
  );
}

export function EnabledCell({ row }: { row: Row<AdminModel> }) {
  const { t } = useTranslation("admin");
  const model = row.original;
  const updateModel = useAdminUpdateModel();

  return (
    <div className="flex items-center gap-2">
      <Switch
        checked={model.enabled}
        onCheckedChange={(enabled) => updateModel.mutate({ id: model.id, data: { enabled } })}
        disabled={updateModel.isPending}
        aria-label={t("models.enabled")}
      />
      <span className="text-muted-foreground text-xs">
        {model.enabled ? t("models.statusEnabled") : t("models.statusDisabled")}
      </span>
    </div>
  );
}
