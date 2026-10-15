import { useState } from "react";
import { Circle, Diamond, Info, Save, SquarePen, Star, Zap } from "lucide-react";
import { useTranslation } from "react-i18next";

import type { UserTier } from "@aibuddy/common";
import { Badge } from "@aibuddy/app/components/ui/badge";
import { Button } from "@aibuddy/app/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@aibuddy/app/components/ui/dialog";
import { Input } from "@aibuddy/app/components/ui/input";
import { Label } from "@aibuddy/app/components/ui/label";
import { SaveButton } from "@aibuddy/app/components/ui/save-button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@aibuddy/app/components/ui/select";
import { useAdminUpdateTierConfig } from "@aibuddy/web-admin/hooks/use-admin";

// ============================================================================
// A tier differs ONLY in QUOTA (credits + overage) and its default models.
// CAPABILITY (tools, step budget, MCP) is universal — provided by the system,
// NOT configured per tier — so this panel never edits it. See the memory note
// "capability-universal-tier-is-quota".
// ============================================================================

export interface AdminModel {
  id: string;
  name: string;
  enabled: boolean;
  sortOrder: number;
  [key: string]: unknown;
}

export interface AdminTierConfig {
  tier: UserTier;
  displayName: string;
  description: string | null;
  defaultModelId: string;
  compactionModelId: string;
  monthlyCredits: number;
  overageStrategy: string;
  overageLimit: number;
  isDefault: boolean;
  sortOrder: number;
  [key: string]: unknown;
}

const TIER_ICONS = { free: Circle, lite: Zap, pro: Star, ultra: Diamond };

const TIER_COLORS: Record<string, string> = {
  free: "bg-muted text-muted-foreground",
  lite: "bg-emerald-500/10 text-emerald-700 dark:text-emerald-400",
  pro: "bg-blue-500/10 text-blue-700 dark:text-blue-400",
  ultra: "bg-violet-500/10 text-violet-700 dark:text-violet-400",
};

const OVERAGE_STRATEGIES = ["block", "overage_limit", "allow"] as const;

// ============================================================================
// Edit Dialog — models + quota only
// ============================================================================

function EditTierConfigDialog({
  config,
  models,
  open,
  onOpenChange,
}: {
  config: AdminTierConfig;
  models: AdminModel[];
  open: boolean;
  onOpenChange: (v: boolean) => void;
}) {
  const { t } = useTranslation("admin");
  const updateTierConfig = useAdminUpdateTierConfig();
  const [defaultModelId, setDefaultModelId] = useState(config.defaultModelId);
  const [compactionModelId, setCompactionModelId] = useState(config.compactionModelId);
  const [monthlyCredits, setMonthlyCredits] = useState(config.monthlyCredits);
  const [overageStrategy, setOverageStrategy] = useState(config.overageStrategy);
  const [overageLimit, setOverageLimit] = useState(config.overageLimit);

  // Every model is usable by every tier now (models are no longer tier-gated).
  const enabledModels = models.filter((m) => m.enabled);

  const validQuota =
    Number.isInteger(monthlyCredits) &&
    monthlyCredits >= 0 &&
    (overageStrategy !== "overage_limit" || (Number.isInteger(overageLimit) && overageLimit >= 0));
  const handleSave = () => {
    updateTierConfig.mutate(
      { tier: config.tier, data: { defaultModelId, compactionModelId, monthlyCredits, overageStrategy, overageLimit } },
      { onSuccess: () => onOpenChange(false) },
    );
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(value) => {
        if (!updateTierConfig.isPending) onOpenChange(value);
      }}
    >
      <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>
            {t("tiers.editTierTitle", { name: config.displayName })}
            <Badge variant="outline" className="ml-2 text-xs">
              {config.tier}
            </Badge>
          </DialogTitle>
          <DialogDescription>{config.description}</DialogDescription>
        </DialogHeader>

        <div className="space-y-5">
          <div>
            <p className="text-muted-foreground mb-2 text-xs font-medium tracking-wide uppercase">{t("tiers.quota")}</p>
            <div className="grid gap-3 sm:grid-cols-3">
              <div className="space-y-1.5">
                <Label htmlFor="tier-monthly-credits" className="text-xs">
                  {t("tiers.monthlyCredits")}
                </Label>
                <Input
                  id="tier-monthly-credits"
                  type="number"
                  min={0}
                  value={monthlyCredits}
                  onChange={(e) => setMonthlyCredits(Number(e.target.value))}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="tier-overage-strategy" className="text-xs">
                  {t("tiers.overageStrategy")}
                </Label>
                <Select value={overageStrategy} onValueChange={setOverageStrategy}>
                  <SelectTrigger id="tier-overage-strategy" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent matchTriggerWidth>
                    {OVERAGE_STRATEGIES.map((s) => (
                      <SelectItem key={s} value={s}>
                        {t(`tiers.overage.${s}`)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="tier-overage-limit" className="text-xs">
                  {t("tiers.overageLimit")}
                </Label>
                <Input
                  id="tier-overage-limit"
                  type="number"
                  min={0}
                  value={overageLimit}
                  onChange={(e) => setOverageLimit(Number(e.target.value))}
                  disabled={overageStrategy !== "overage_limit"}
                />
              </div>
            </div>
          </div>

          <div>
            <p className="text-muted-foreground mb-2 text-xs font-medium tracking-wide uppercase">
              {t("tiers.defaults")}
            </p>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="tier-default-model" className="text-xs">
                  {t("tiers.defaultModel")}
                </Label>
                <Select value={defaultModelId} onValueChange={setDefaultModelId}>
                  <SelectTrigger id="tier-default-model" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent matchTriggerWidth>
                    {enabledModels.map((m) => (
                      <SelectItem key={m.id} value={m.id}>
                        {m.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="tier-compaction-model" className="text-xs">
                  {t("tiers.compactionModel")}
                </Label>
                <Select value={compactionModelId} onValueChange={setCompactionModelId}>
                  <SelectTrigger id="tier-compaction-model" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent matchTriggerWidth>
                    {enabledModels.map((m) => (
                      <SelectItem key={m.id} value={m.id}>
                        {m.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>
          </div>

          <p className="text-muted-foreground text-xs leading-relaxed">{t("tiers.capabilityNote")}</p>
        </div>

        {updateTierConfig.isError && (
          <p role="alert" className="text-destructive text-sm">
            {t("tiers.saveError")}
          </p>
        )}
        <DialogFooter>
          <Button variant="outline" disabled={updateTierConfig.isPending} onClick={() => onOpenChange(false)}>
            {t("tiers.cancel")}
          </Button>
          <SaveButton
            onClick={handleSave}
            pending={updateTierConfig.isPending}
            disabled={!validQuota}
            icon={Save}
            label={t("tiers.save")}
          />
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ============================================================================
// Tier Row
// ============================================================================

function TierConfigRow({ config, models }: { config: AdminTierConfig; models: AdminModel[] }) {
  const { t, i18n } = useTranslation("admin");
  const [editOpen, setEditOpen] = useState(false);
  const TierIcon = TIER_ICONS[config.tier] ?? Zap;
  const number = (value: number) => value.toLocaleString(i18n.language);
  return (
    <>
      <li className="hover:bg-muted/30 grid grid-cols-2 items-start gap-x-5 gap-y-5 px-5 py-6 transition-colors lg:grid-cols-[1.2fr_0.85fr_1fr_1.5fr_auto] lg:items-center lg:gap-6 lg:px-6">
        <div className="col-span-2 flex min-w-0 items-start gap-3 lg:col-span-1">
          <div
            className={`flex size-9 shrink-0 items-center justify-center rounded-md ${TIER_COLORS[config.tier] ?? "bg-muted text-muted-foreground"}`}
          >
            <TierIcon className="size-5" aria-hidden="true" />
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-sm font-semibold">{config.displayName}</h2>
              {config.isDefault && (
                <Badge variant="secondary" className="text-2xs">
                  {t("tiers.default")}
                </Badge>
              )}
            </div>
            {config.description && (
              <p className="text-muted-foreground mt-1 text-xs leading-relaxed">{config.description}</p>
            )}
          </div>
        </div>
        <div>
          <p className="text-muted-foreground mb-1 text-xs lg:hidden">{t("tiers.monthlyCredits")}</p>
          <p className="text-2xl font-semibold tracking-tight tabular-nums">{number(config.monthlyCredits)}</p>
          <p className="text-muted-foreground mt-1 text-xs">{t("tiers.creditsPerMonth")}</p>
        </div>
        <div>
          <p className="text-muted-foreground mb-1 text-xs lg:hidden">{t("tiers.overageStrategy")}</p>
          <p className="text-sm font-medium">{t(`tiers.overage.${config.overageStrategy}`, config.overageStrategy)}</p>
          {config.overageStrategy === "overage_limit" && (
            <p className="text-muted-foreground mt-1 text-xs tabular-nums">
              {t("tiers.limitValue", { value: number(config.overageLimit) })}
            </p>
          )}
        </div>
        <dl className="col-span-2 min-w-0 space-y-2 lg:col-span-1">
          {[
            ["defaultModel", config.defaultModelId],
            ["compactionModel", config.compactionModelId],
          ].map(([label, id]) => {
            const model = models.find((item) => item.id === id);
            return (
              <div key={label} className="grid grid-cols-[auto_1fr] items-baseline gap-x-3 gap-y-1 text-xs">
                <dt className="text-muted-foreground">{t(`tiers.${label}`)}</dt>
                <dd className="min-w-0 font-medium break-words">
                  {model?.name ?? (id || "—")}
                  {(!model || !model.enabled) && (
                    <span className="text-destructive mt-1 block font-normal">
                      {t(model ? "tiers.modelDisabled" : "tiers.modelMissing")}
                    </span>
                  )}
                </dd>
              </div>
            );
          })}
        </dl>
        <Button
          variant="ghost"
          size="sm"
          className="col-span-2 w-16 justify-self-end lg:col-span-1"
          aria-label={t("tiers.editTierTitle", { name: config.displayName })}
          onClick={() => setEditOpen(true)}
        >
          <SquarePen className="size-3.5" />
          {t("tiers.edit")}
        </Button>
      </li>
      {editOpen && <EditTierConfigDialog config={config} models={models} open={editOpen} onOpenChange={setEditOpen} />}
    </>
  );
}

export function TierConfigPanel({ tierConfigs, models }: { tierConfigs: AdminTierConfig[]; models: AdminModel[] }) {
  const { t } = useTranslation("admin");
  const sorted = [...tierConfigs].sort((a, b) => a.sortOrder - b.sortOrder);
  return (
    <div className="space-y-4">
      <div className="card overflow-hidden rounded-xl">
        <div
          aria-hidden="true"
          className="text-muted-foreground bg-muted border-border/60 hidden grid-cols-[1.2fr_0.85fr_1fr_1.5fr_auto] items-center gap-6 border-b px-6 py-3 text-xs font-medium lg:grid"
        >
          <span>{t("tiers.tier")}</span>
          <span>{t("tiers.monthlyCredits")}</span>
          <span>{t("tiers.overageStrategy")}</span>
          <span>{t("tiers.models")}</span>
          <span className="w-16 text-right">{t("tiers.actions")}</span>
        </div>
        {sorted.length ? (
          <ul aria-label={t("tiers.title")} className="divide-border divide-y">
            {sorted.map((config) => (
              <TierConfigRow key={config.tier} config={config} models={models} />
            ))}
          </ul>
        ) : (
          <p className="text-muted-foreground px-6 py-12 text-center text-sm">{t("tiers.empty")}</p>
        )}
      </div>
      <p className="text-muted-foreground flex items-start gap-2 px-1 text-xs leading-relaxed">
        <Info className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
        {t("tiers.capabilityNote")}
      </p>
    </div>
  );
}
