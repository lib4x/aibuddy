import { Plus, SquarePen, Trash2, X } from "lucide-react";
import { useTranslation } from "react-i18next";

import type { ApiKeyInfo, Model, ProviderMeta } from "@aibuddy/common";

import { cn } from "@/lib/utils";
import { ProviderIcon } from "@/components/provider-icon";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";

interface ProviderCardProps {
  provider: ProviderMeta;
  apiKey: ApiKeyInfo;
  models: Model[];
  onToggleEnabled: (enabled: boolean) => void;
  onDelete: () => void;
  onAddModel: () => void;
  onEditModel: (model: Model) => void;
  onDeleteModel: (id: string) => void;
}

export function ProviderCard({
  provider,
  apiKey,
  models,
  onToggleEnabled,
  onDelete,
  onAddModel,
  onEditModel,
  onDeleteModel,
}: ProviderCardProps) {
  const { t } = useTranslation("toolkit");
  return (
    <div className="bg-card surface-elevated rounded-lg">
      {/* Identity: icon + name + status + description */}
      <div className="flex items-start justify-between gap-3 p-4 pb-0">
        <div className="flex min-w-0 items-start gap-3">
          <ProviderIcon provider={provider.id} size="lg" />
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className="font-prose text-sm font-semibold">{provider.name}</span>
              <StatusPill enabled={apiKey.enabled} />
            </div>
            <p className="text-muted-foreground mt-1 text-xs">
              {t(`providerDescriptions.${provider.id}`, { defaultValue: t("providerDescriptions._fallback") })}
            </p>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          <Switch checked={apiKey.enabled} onCheckedChange={onToggleEnabled} />
          <Button
            variant="ghost"
            size="sm"
            className="text-muted-foreground hover:text-destructive size-8"
            onClick={onDelete}
          >
            <Trash2 className="size-4" />
          </Button>
        </div>
      </div>

      {/* Credentials: labeled key-value rows — endpoint (where) then secret (what) */}
      <dl className="text-muted-foreground space-y-2 p-4 text-xs">
        {apiKey.baseUrl && (
          <div className="flex items-center gap-3">
            <dt className="w-20 shrink-0">{t("apiKeyForm.baseUrlLabel")}</dt>
            <dd className="text-foreground/80 min-w-0 flex-1 truncate">{apiKey.baseUrl}</dd>
          </div>
        )}
        <div className="flex items-center gap-3">
          <dt className="w-20 shrink-0">{t("apiKeyForm.apiKeyLabel")}</dt>
          <dd className="text-foreground/80 min-w-0 flex-1 truncate font-mono">{apiKey.maskedKey}</dd>
        </div>
      </dl>

      {/* Models section */}
      <div className="border-t px-4 py-3">
        <div className="mb-2 flex items-center justify-between">
          <span className="text-muted-foreground text-xs font-medium uppercase">
            {t("providerCard.models")}
            {models.length > 0 && <span className="ml-1 tabular-nums opacity-60">{models.length}</span>}
          </span>
          {models.length > 0 && (
            <Button variant="ghost" size="sm" className="h-6 px-2 text-xs" onClick={onAddModel}>
              <Plus className="mr-1 size-3" />
              {t("providerCard.add")}
            </Button>
          )}
        </div>

        {models.length > 0 ? (
          <div className="overflow-hidden rounded-md border">
            <ModelTableHeader />
            {models.map((m) => (
              <ModelRow key={m.id} model={m} onEdit={() => onEditModel(m)} onDelete={() => onDeleteModel(m.id)} />
            ))}
          </div>
        ) : (
          <Button variant="ghost" size="sm" className="text-muted-foreground h-7 text-xs" onClick={onAddModel}>
            <Plus className="mr-1 size-3.5" />
            {t("providerCard.addModelForProvider")}
          </Button>
        )}
      </div>
    </div>
  );
}

/** Shared grid template so header + rows stay column-aligned. */
const MODEL_GRID = "grid grid-cols-[minmax(0,1fr)_4rem_4.5rem_6rem_3.5rem] items-center gap-3";

function ModelTableHeader() {
  const { t } = useTranslation("toolkit");
  return (
    <div
      className={cn(
        MODEL_GRID,
        "text-muted-foreground bg-muted/40 text-2xs border-b px-3 py-1.5 font-medium tracking-wide uppercase",
      )}
    >
      <span>{t("providerCard.colModel")}</span>
      <span className="text-right">{t("providerCard.colContext")}</span>
      <span className="text-right">{t("providerCard.colMaxOut")}</span>
      <span className="text-right">{t("providerCard.colPrice")}</span>
      <span />
    </div>
  );
}

function ModelRow({ model, onEdit, onDelete }: { model: Model; onEdit: () => void; onDelete: () => void }) {
  const price = formatPrice(model.inputPrice, model.outputPrice);
  return (
    <div className={cn(MODEL_GRID, "group hover:bg-muted/30 border-b px-3 py-2 transition-colors last:border-b-0")}>
      <div className="min-w-0">
        <div className="font-prose truncate text-sm">{model.name}</div>
        <div className="text-muted-foreground truncate font-mono text-xs">{model.slug}</div>
      </div>
      <span className="text-right text-xs tabular-nums">{formatTokenCount(model.contextWindow)}</span>
      <span className="text-right text-xs tabular-nums">{formatTokenCount(model.maxOutput)}</span>
      <span className="text-muted-foreground text-right text-xs tabular-nums">{price ?? "—"}</span>
      <div className="flex items-center justify-end gap-0.5 opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100">
        <Button variant="ghost" size="sm" className="size-6" onClick={onEdit}>
          <SquarePen className="size-3.5" />
        </Button>
        <Button variant="ghost" size="sm" className="hover:text-destructive size-6" onClick={onDelete}>
          <X className="size-3.5" />
        </Button>
      </div>
    </div>
  );
}

function StatusPill({ enabled }: { enabled: boolean }) {
  const { t } = useTranslation("toolkit");
  return (
    <span
      className={cn(
        "text-2xs inline-flex items-center gap-1 rounded-full px-1.5 py-0.5 font-medium",
        enabled ? "bg-green-500/10 text-green-600 dark:text-green-400" : "bg-muted text-muted-foreground",
      )}
    >
      <span className={cn("size-1.5 rounded-full", enabled ? "bg-green-500" : "bg-muted-foreground/40")} />
      {enabled ? t("providerCard.enabled") : t("providerCard.disabled")}
    </span>
  );
}

/** USD per 1M tokens → `$3 / $15`. Returns null when both are zero (unpriced). */
function formatPrice(input: number, output: number): string | null {
  if (!input && !output) return null;
  return `$${trimNum(input)} / $${trimNum(output)}`;
}

function trimNum(n: number): string {
  return Number.isInteger(n) ? String(n) : n.toFixed(2).replace(/\.?0+$/, "");
}

function formatTokenCount(tokens: number): string {
  if (tokens >= 1_000_000) return `${(tokens / 1_000_000).toFixed(tokens % 1_000_000 === 0 ? 0 : 1)}M`;
  if (tokens >= 1_000) return `${(tokens / 1_000).toFixed(tokens % 1_000 === 0 ? 0 : 1)}K`;
  return String(tokens);
}
