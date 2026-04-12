import { Plus, SquarePen, Trash2, X } from "lucide-react";
import { useTranslation } from "react-i18next";

import type { ApiKeyInfo, Model, ProviderMeta } from "@zapvol/common";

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
    <div className="bg-card rounded-lg border">
      {/* Provider header */}
      <div className="flex items-center justify-between p-4">
        <div className="flex items-center gap-3">
          <ProviderIcon provider={provider.id} />
          <div>
            <div className="flex items-center gap-2">
              <span className="text-sm font-medium">{provider.name}</span>
              <span className="text-muted-foreground font-mono text-xs">{apiKey.maskedKey}</span>
            </div>
            {apiKey.baseUrl && <span className="text-muted-foreground text-xs">{apiKey.baseUrl}</span>}
          </div>
        </div>

        <div className="flex items-center gap-2">
          <Switch checked={apiKey.enabled} onCheckedChange={onToggleEnabled} />
          <Button variant="ghost" size="sm" className="size-8" onClick={onDelete}>
            <Trash2 className="size-4" />
          </Button>
        </div>
      </div>

      {/* Models list */}
      {models.length > 0 && (
        <div className="border-t px-4 py-3">
          <div className="mb-2 flex items-center justify-between">
            <span className="text-muted-foreground text-xs font-medium uppercase">{t("providerCard.models")}</span>
            <Button variant="ghost" size="sm" className="h-6 px-2 text-xs" onClick={onAddModel}>
              <Plus className="mr-1 size-3" />
              {t("providerCard.add")}
            </Button>
          </div>
          <div className="space-y-1">
            {models.map((m) => (
              <div key={m.id} className="flex items-center justify-between rounded-md py-1.5 pr-1 pl-2">
                <div className="flex items-center gap-3">
                  <div>
                    <span className="text-sm">{m.name}</span>
                    <span className="text-muted-foreground ml-2 font-mono text-xs">{m.slug}</span>
                  </div>
                  <span className="text-muted-foreground text-[11px]">{formatTokenCount(m.contextWindow)} ctx</span>
                </div>
                <div className="flex items-center gap-0.5">
                  <Button variant="ghost" size="sm" className="size-6" onClick={() => onEditModel(m)}>
                    <SquarePen className="size-3.5" />
                  </Button>
                  <Button variant="ghost" size="sm" className="size-6" onClick={() => onDeleteModel(m.id)}>
                    <X className="size-3.5" />
                  </Button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* No models yet */}
      {models.length === 0 && (
        <div className="border-t px-4 py-3">
          <Button variant="ghost" size="sm" className="text-muted-foreground h-7 text-xs" onClick={onAddModel}>
            <Plus className="mr-1 size-3.5" />
            {t("providerCard.addModelForProvider")}
          </Button>
        </div>
      )}
    </div>
  );
}

function formatTokenCount(tokens: number): string {
  if (tokens >= 1_000_000) return `${(tokens / 1_000_000).toFixed(tokens % 1_000_000 === 0 ? 0 : 1)}M`;
  if (tokens >= 1_000) return `${(tokens / 1_000).toFixed(tokens % 1_000 === 0 ? 0 : 1)}K`;
  return String(tokens);
}
