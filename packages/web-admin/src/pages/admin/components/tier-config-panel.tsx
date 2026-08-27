import { useState } from "react";
import { Icon } from "@iconify/react";
import { SquarePen } from "lucide-react";
import { useTranslation } from "react-i18next";

import type { ModelTier } from "@aibuddy/common";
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
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@aibuddy/app/components/ui/select";
import { useAdminUpdateTierConfig } from "@aibuddy/web-admin/hooks/use-admin";

// ============================================================================
// A tier differs ONLY in QUOTA (credits + overage) and its default models.
// CAPABILITY (tools, step budget, MCP) is universal — provided by the system,
// NOT configured per tier — so this panel never edits it. See the memory note
// "capability-universal-tier-is-quota".
// ============================================================================

interface AdminModel {
  id: string;
  name: string;
  enabled: boolean;
  sortOrder: number;
  [key: string]: unknown;
}

interface AdminTierConfig {
  tier: ModelTier;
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

const TIER_ICONS: Record<string, string> = {
  lite: "mdi:lightning-bolt-outline",
  pro: "mdi:star-outline",
  ultra: "mdi:diamond-outline",
};

const TIER_COLORS: Record<string, string> = {
  lite: "text-green-600",
  pro: "text-blue-600",
  ultra: "text-purple-600",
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
  const [saving, setSaving] = useState(false);

  // Every model is usable by every tier now (models are no longer tier-gated).
  const enabledModels = models.filter((m) => m.enabled);

  const handleSave = async () => {
    setSaving(true);
    try {
      await new Promise<void>((resolve, reject) => {
        updateTierConfig.mutate(
          {
            tier: config.tier,
            data: { defaultModelId, compactionModelId, monthlyCredits, overageStrategy, overageLimit },
          },
          { onSuccess: () => resolve(), onError: reject },
        );
      });
      onOpenChange(false);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-2xl">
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
            <p className="text-muted-foreground mb-2 text-xs font-medium tracking-wide uppercase">
              {t("tiers.defaults")}
            </p>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label className="text-xs">{t("tiers.defaultModel")}</Label>
                <Select value={defaultModelId} onValueChange={setDefaultModelId}>
                  <SelectTrigger className="w-full">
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
                <Label className="text-xs">{t("tiers.compactionModel")}</Label>
                <Select value={compactionModelId} onValueChange={setCompactionModelId}>
                  <SelectTrigger className="w-full">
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

          <div>
            <p className="text-muted-foreground mb-2 text-xs font-medium tracking-wide uppercase">{t("tiers.quota")}</p>
            <div className="grid grid-cols-3 gap-3">
              <div className="space-y-1.5">
                <Label className="text-xs">{t("tiers.monthlyCredits")}</Label>
                <Input
                  type="number"
                  min={0}
                  value={monthlyCredits}
                  onChange={(e) => setMonthlyCredits(Number(e.target.value))}
                />
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs">{t("tiers.overageStrategy")}</Label>
                <Select value={overageStrategy} onValueChange={setOverageStrategy}>
                  <SelectTrigger className="w-full">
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
                <Label className="text-xs">{t("tiers.overageLimit")}</Label>
                <Input
                  type="number"
                  min={0}
                  value={overageLimit}
                  onChange={(e) => setOverageLimit(Number(e.target.value))}
                  disabled={overageStrategy !== "overage_limit"}
                />
              </div>
            </div>
          </div>

          <p className="text-muted-foreground text-xs leading-relaxed">{t("tiers.capabilityNote")}</p>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            {t("tiers.cancel")}
          </Button>
          <Button onClick={handleSave} disabled={saving}>
            {saving && <Icon icon="mdi:loading" className="size-3.5 animate-spin" />}
            {t("tiers.save")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ============================================================================
// Tier Row
// ============================================================================

function TierConfigRow({ config, models }: { config: AdminTierConfig; models: AdminModel[] }) {
  const { t } = useTranslation("admin");
  const [editOpen, setEditOpen] = useState(false);

  const modelName = (id: string) => models.find((m) => m.id === id)?.name ?? id;
  const overageLabel = t(`tiers.overage.${config.overageStrategy}`, config.overageStrategy);

  return (
    <>
      <div className="hover:bg-muted/40 px-4 py-5 transition-colors">
        <div className="flex items-start justify-between gap-4">
          {/* Identity — the icon spans the full height of the two lines (tier + description) */}
          <div className="flex min-w-0 items-center gap-3">
            <Icon
              icon={TIER_ICONS[config.tier] ?? "mdi:circle-outline"}
              className={`size-8 shrink-0 ${TIER_COLORS[config.tier] ?? ""}`}
            />
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <p className="text-sm font-semibold">{config.displayName}</p>
                <Badge variant="outline" className={`text-2xs ${TIER_COLORS[config.tier] ?? ""}`}>
                  {config.tier}
                </Badge>
                {config.isDefault && (
                  <Badge variant="secondary" className="text-2xs">
                    {t("tiers.default")}
                  </Badge>
                )}
              </div>
              {config.description && <p className="text-muted-foreground mt-0.5 text-xs">{config.description}</p>}
            </div>
          </div>
          <Button
            variant="ghost"
            size="icon-sm"
            className="text-muted-foreground shrink-0"
            onClick={() => setEditOpen(true)}
          >
            <SquarePen className="size-4" />
          </Button>
        </div>

        {/* Stats — plain, equal weight (quota isn't singled out) */}
        <div className="text-muted-foreground mt-3 grid grid-cols-4 gap-4 text-xs">
          <div>
            <span>{t("tiers.defaultModel")}</span>
            <p className="text-foreground mt-0.5 font-medium">{modelName(config.defaultModelId)}</p>
          </div>
          <div>
            <span>{t("tiers.compactionModel")}</span>
            <p className="text-foreground mt-0.5 font-medium">{modelName(config.compactionModelId)}</p>
          </div>
          <div>
            <span>{t("tiers.monthlyCredits")}</span>
            <p className="text-foreground mt-0.5 font-medium tabular-nums">{config.monthlyCredits.toLocaleString()}</p>
          </div>
          <div>
            <span>{t("tiers.overageStrategy")}</span>
            <p className="text-foreground mt-0.5 font-medium">
              {overageLabel}
              {config.overageStrategy === "overage_limit" ? ` (${config.overageLimit})` : ""}
            </p>
          </div>
        </div>
      </div>

      <EditTierConfigDialog config={config} models={models} open={editOpen} onOpenChange={setEditOpen} />
    </>
  );
}

// ============================================================================
// Main Panel
// ============================================================================

export function TierConfigPanel({ tierConfigs, models }: { tierConfigs: AdminTierConfig[]; models: AdminModel[] }) {
  const sorted = [...tierConfigs].sort((a, b) => a.sortOrder - b.sortOrder);

  return (
    <div className="border-border divide-border divide-y rounded-xl border">
      {sorted.map((config) => (
        <TierConfigRow key={config.tier} config={config} models={models} />
      ))}
    </div>
  );
}
