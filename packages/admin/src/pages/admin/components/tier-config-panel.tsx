import { useState } from "react";
import { Icon } from "@iconify/react";
import { SquarePen, TriangleAlert } from "lucide-react";
import { useTranslation } from "react-i18next";

import { CORE_TOOL_NAMES, TOOL_GROUPS } from "@aibuddy/common";
import type { ModelTier } from "@aibuddy/common";

import { Badge } from "@aibuddy/app/components/ui/badge";
import { Button } from "@aibuddy/app/components/ui/button";
import { Checkbox } from "@aibuddy/app/components/ui/checkbox";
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
import { Tooltip, TooltipContent, TooltipTrigger } from "@aibuddy/app/components/ui/tooltip";
import { useAdminUpdateSystemMcpServer, useAdminUpdateTierConfig } from "@aibuddy/web-admin/hooks/use-admin";
import {
  capabilityKeys,
  foldedToolKeys,
  useToolGroupLabels,
  useToolMetaMap,
  useToolMetas,
} from "@aibuddy/app/hooks/use-tool-meta";

// ============================================================================
// Types (from admin API responses)
// ============================================================================

interface AdminModel {
  id: string;
  slug: string;
  name: string;
  provider: string;
  minTier: ModelTier;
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
  allowedTools: string[];
  maxSteps: number;
  isDefault: boolean;
  sortOrder: number;
  [key: string]: unknown;
}

interface AdminMcpServer {
  id: string;
  name: string;
  displayName: string;
  icon: string | null;
  minTier: string;
  enabled: boolean;
  sortOrder: number;
  [key: string]: unknown;
}

// ============================================================================
// Helpers
// ============================================================================

const TIER_ORDER: Record<string, number> = { lite: 0, pro: 1, ultra: 2 };

function isTierAccessible(userTier: string, requiredTier: string): boolean {
  return (TIER_ORDER[userTier] ?? 0) >= (TIER_ORDER[requiredTier] ?? 0);
}

const TIER_ICONS: Record<string, string> = {
  lite: "mdi:lightning-bolt-outline",
  pro: "mdi:star-outline",
  ultra: "mdi:diamond-outline",
};

const NEXT_TIER: Record<string, string> = { lite: "pro", pro: "ultra" };

// ============================================================================
// Tool Selector
// ============================================================================

function ToolSelector({ selected, onChange }: { selected: string[]; onChange: (tools: string[]) => void }) {
  const { t } = useTranslation("admin");
  const toolMetas = useToolMetas();
  const groupLabels = useToolGroupLabels();
  const folded = foldedToolKeys(toolMetas);

  // A capability row owns its own key plus any folded `alternates` (e.g. Planning owns
  // write_todos + planning). Toggle moves the whole set so a tier never grants only one.
  const toggle = (meta: (typeof toolMetas)[number]) => {
    const keys = capabilityKeys(meta);
    const rest = selected.filter((t) => !keys.includes(t));
    const allOn = keys.every((k) => selected.includes(k));
    onChange(allOn ? rest : [...rest, ...keys]);
  };

  return (
    <div className="space-y-3">
      {TOOL_GROUPS.map((group) => {
        const tools = toolMetas.filter((tm) => tm.group === group && !folded.has(tm.key));
        return (
          <div key={group}>
            <p className="text-muted-foreground text-2xs mb-1.5 font-medium tracking-wide uppercase">
              {groupLabels[group]}
            </p>
            <div className="grid grid-cols-2 gap-1.5">
              {tools.map((tool) => {
                // Core 工具是 agent 流程必需,禁止关闭 — 即使 allowedTools 没包含,也强制显示为启用
                const isCore = tool.group === "core";
                const isChecked = isCore || capabilityKeys(tool).every((k) => selected.includes(k));
                const isHighRisk = tool.riskLevel === "high";

                return (
                  <Tooltip key={tool.key}>
                    <TooltipTrigger asChild>
                      <label
                        className={"flex items-center gap-2 text-sm" + (isCore ? " cursor-not-allowed opacity-70" : "")}
                      >
                        <Checkbox
                          checked={isChecked}
                          disabled={isCore}
                          onCheckedChange={isCore ? undefined : () => toggle(tool)}
                        />
                        <tool.Icon className="text-muted-foreground size-4 shrink-0" />
                        <span className="truncate">{tool.label}</span>
                        {isHighRisk && (
                          <TriangleAlert
                            className="ml-auto size-3.5 shrink-0 text-amber-500 dark:text-amber-400"
                            aria-label="High-risk capability"
                          />
                        )}
                        {isCore && (
                          <span className="text-muted-foreground text-2xs ml-auto shrink-0 tracking-wide uppercase">
                            {t("tiers.required")}
                          </span>
                        )}
                      </label>
                    </TooltipTrigger>
                    <TooltipContent side="top" className="max-w-xs text-pretty">
                      <p className="text-xs leading-snug">{tool.description}</p>
                      {isCore && (
                        <p className="text-muted-foreground text-2xs mt-1 leading-snug">{t("tiers.coreHint")}</p>
                      )}
                      {isHighRisk && (
                        <p className="text-2xs mt-1 leading-snug text-amber-600 dark:text-amber-400">
                          {t("tiers.highRiskHint")}
                        </p>
                      )}
                    </TooltipContent>
                  </Tooltip>
                );
              })}
            </div>
          </div>
        );
      })}
    </div>
  );
}

// ============================================================================
// MCP Selector
// ============================================================================

function TierMcpSelector({
  tier,
  mcpServers,
  mcpTierOverrides,
  onChange,
}: {
  tier: ModelTier;
  mcpServers: AdminMcpServer[];
  mcpTierOverrides: Record<string, string>;
  onChange: (overrides: Record<string, string>) => void;
}) {
  const enabledServers = mcpServers.filter((s) => s.enabled);

  const isChecked = (server: AdminMcpServer) => {
    const minTier = mcpTierOverrides[server.id] ?? server.minTier;
    return isTierAccessible(tier, minTier);
  };

  const toggle = (server: AdminMcpServer) => {
    const currentMinTier = mcpTierOverrides[server.id] ?? server.minTier;
    const accessible = isTierAccessible(tier, currentMinTier);

    if (accessible) {
      const nextTier = NEXT_TIER[tier];
      if (nextTier) {
        onChange({ ...mcpTierOverrides, [server.id]: nextTier });
      }
    } else {
      onChange({ ...mcpTierOverrides, [server.id]: tier });
    }
  };

  const { t } = useTranslation("admin");

  if (enabledServers.length === 0) {
    return <p className="text-muted-foreground text-xs">{t("tiers.noSystemMcpServers")}</p>;
  }

  return (
    <div className="space-y-1.5">
      {enabledServers.map((server) => (
        <label key={server.id} className="flex items-center gap-2 text-sm">
          <Checkbox checked={isChecked(server)} onCheckedChange={() => toggle(server)} />
          <span className="truncate">{server.displayName}</span>
        </label>
      ))}
    </div>
  );
}

// ============================================================================
// Edit Dialog
// ============================================================================

function EditTierConfigDialog({
  config,
  models,
  mcpServers,
  open,
  onOpenChange,
}: {
  config: AdminTierConfig;
  models: AdminModel[];
  mcpServers: AdminMcpServer[];
  open: boolean;
  onOpenChange: (v: boolean) => void;
}) {
  const { t } = useTranslation("admin");
  const updateTierConfig = useAdminUpdateTierConfig();
  const updateMcpServer = useAdminUpdateSystemMcpServer();
  const [defaultModelId, setDefaultModelId] = useState(config.defaultModelId);
  const [compactionModelId, setCompactionModelId] = useState(config.compactionModelId);
  const [maxSteps, setMaxSteps] = useState(config.maxSteps);
  // 合并 core 工具 — agent 运行时硬依赖,即便历史 DB 里缺失也强制补齐。
  // ToolSelector 会在 UI 层锁定 core 工具不可关闭,这里是数据层兜底。
  const [allowedTools, setAllowedTools] = useState<string[]>(() => {
    const present = new Set(config.allowedTools);
    for (const key of CORE_TOOL_NAMES) present.add(key);
    return [...present];
  });
  const [mcpTierOverrides, setMcpTierOverrides] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);

  const enabledModels = models.filter((m) => m.enabled && isTierAccessible(config.tier, m.minTier));

  const handleSave = async () => {
    setSaving(true);
    try {
      await new Promise<void>((resolve, reject) => {
        updateTierConfig.mutate(
          { tier: config.tier, data: { defaultModelId, compactionModelId, maxSteps, allowedTools } },
          { onSuccess: () => resolve(), onError: reject },
        );
      });

      const mcpUpdates = Object.entries(mcpTierOverrides).filter(([id, newTier]) => {
        const server = mcpServers.find((s) => s.id === id);
        return server && server.minTier !== newTier;
      });

      await Promise.all(
        mcpUpdates.map(
          ([id, minTier]) =>
            new Promise<void>((resolve, reject) => {
              updateMcpServer.mutate({ id, data: { minTier } }, { onSuccess: () => resolve(), onError: reject });
            }),
        ),
      );

      onOpenChange(false);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>
            {t("tiers.editTierTitle", { name: config.displayName })}
            <Badge variant="outline" className="ml-2 text-xs">
              {config.tier}
            </Badge>
          </DialogTitle>
          <DialogDescription>{config.description}</DialogDescription>
        </DialogHeader>

        <div className="flex gap-6">
          <div className="w-2/5 space-y-3">
            <p className="text-muted-foreground text-xs font-medium tracking-wide uppercase">
              {t("tiers.modelsAndLimits")}
            </p>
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
            <div className="space-y-1.5">
              <Label className="text-xs">{t("tiers.maxSteps")}</Label>
              <Input
                aria-label={t("tiers.maxSteps")}
                type="number"
                value={maxSteps}
                onChange={(e) => setMaxSteps(Number(e.target.value))}
                min={1}
                max={200}
              />
            </div>
          </div>

          <div className="border-border w-3/5 space-y-4 border-l pl-6">
            <div>
              <p className="text-muted-foreground mb-3 text-xs font-medium tracking-wide uppercase">
                {t("tiers.allowedTools")}
              </p>
              <ToolSelector selected={allowedTools} onChange={setAllowedTools} />
            </div>
            <div>
              <p className="text-muted-foreground mb-3 text-xs font-medium tracking-wide uppercase">
                {t("tiers.mcpServers")}
              </p>
              <TierMcpSelector
                tier={config.tier}
                mcpServers={mcpServers}
                mcpTierOverrides={mcpTierOverrides}
                onChange={setMcpTierOverrides}
              />
            </div>
          </div>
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

const TIER_COLORS: Record<string, string> = {
  lite: "text-green-600",
  pro: "text-blue-600",
  ultra: "text-purple-600",
};

function TierConfigRow({
  config,
  models,
  mcpServers,
}: {
  config: AdminTierConfig;
  models: AdminModel[];
  mcpServers: AdminMcpServer[];
}) {
  const { t } = useTranslation("admin");
  const [editOpen, setEditOpen] = useState(false);
  const toolMetaMap = useToolMetaMap();
  // Alternate keys (e.g. `planning`) are shown via their capability row, not as their own badge.
  const folded = foldedToolKeys(Object.values(toolMetaMap));

  const modelName = (id: string) => models.find((m) => m.id === id)?.name ?? id;
  const accessibleMcps = mcpServers.filter((s) => s.enabled && isTierAccessible(config.tier, s.minTier));

  return (
    <>
      <div className="py-5">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-3.5">
            <div className="bg-muted flex size-10 items-center justify-center rounded-lg">
              <Icon
                icon={TIER_ICONS[config.tier] ?? "mdi:circle-outline"}
                className={`size-5 ${TIER_COLORS[config.tier] ?? ""}`}
              />
            </div>
            <div>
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
              {config.description && (
                <p className="text-muted-foreground mt-0.5 max-w-prose text-xs">{config.description}</p>
              )}
            </div>
          </div>
          <Button variant="ghost" size="icon-sm" className="text-muted-foreground" onClick={() => setEditOpen(true)}>
            <SquarePen className="size-4" />
          </Button>
        </div>

        {/* Key stats */}
        <div className="mt-3 ml-[3.375rem] grid grid-cols-3 gap-4 text-xs">
          <div>
            <span className="text-muted-foreground">{t("tiers.defaultModel")}</span>
            <p className="mt-0.5 font-medium">{modelName(config.defaultModelId)}</p>
          </div>
          <div>
            <span className="text-muted-foreground">{t("tiers.compactionModel")}</span>
            <p className="mt-0.5 font-medium">{modelName(config.compactionModelId)}</p>
          </div>
          <div>
            <span className="text-muted-foreground">{t("tiers.maxSteps")}</span>
            <p className="mt-0.5 font-medium">{config.maxSteps}</p>
          </div>
        </div>

        {/* Tools */}
        <div className="mt-3 ml-[3.375rem] flex flex-wrap gap-1">
          {config.allowedTools
            .filter((tool) => !folded.has(tool))
            .map((tool) => {
              const meta = toolMetaMap[tool];
              const ToolIcon = meta?.Icon;
              // A folded capability (e.g. Planning owns write_todos + planning) reads better
              // as its label than the raw owner key; plain single-key tools stay mono raw keys.
              const isCapability = (meta?.alternates?.length ?? 0) > 0;
              return (
                <Badge key={tool} variant="outline" className={isCapability ? "text-2xs" : "text-2xs font-mono"}>
                  {ToolIcon && <ToolIcon className="mr-1 size-3" />}
                  {isCapability && meta ? meta.label : tool}
                </Badge>
              );
            })}
        </div>

        {/* MCP servers */}
        {accessibleMcps.length > 0 && (
          <div className="mt-1.5 ml-[3.375rem] flex flex-wrap gap-1">
            {accessibleMcps.map((s) => (
              <Badge key={s.id} variant="secondary" className="text-2xs">
                {s.icon && <Icon icon={s.icon} className="mr-1 size-3" />}
                {s.displayName}
              </Badge>
            ))}
          </div>
        )}
      </div>

      <EditTierConfigDialog
        config={config}
        models={models}
        mcpServers={mcpServers}
        open={editOpen}
        onOpenChange={setEditOpen}
      />
    </>
  );
}

// ============================================================================
// Main Panel
// ============================================================================

export function TierConfigPanel({
  tierConfigs,
  models,
  mcpServers,
}: {
  tierConfigs: AdminTierConfig[];
  models: AdminModel[];
  mcpServers: AdminMcpServer[];
}) {
  const sorted = [...tierConfigs].sort((a, b) => a.sortOrder - b.sortOrder);

  return (
    <div className="border-border rounded-xl border">
      <div className="divide-border divide-y px-5">
        {sorted.map((config) => (
          <TierConfigRow key={config.tier} config={config} models={models} mcpServers={mcpServers} />
        ))}
      </div>
    </div>
  );
}
