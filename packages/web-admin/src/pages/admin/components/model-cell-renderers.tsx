import type { Row } from "@tanstack/react-table";
import { useTranslation } from "react-i18next";

import { formatProviderName } from "@aibuddy/common";
import { ProviderIcon } from "@aibuddy/app/components/provider-icon";
import { Switch } from "@aibuddy/app/components/ui/switch";
import { cn } from "@aibuddy/app/lib/utils";
import { useAdminUpdateModel } from "@aibuddy/web-admin/hooks/use-admin";

import type { AdminModel } from "./model-types";

export function NameCell({ row }: { row: Row<AdminModel> }) {
  const model = row.original;

  return (
    <div className="flex items-center gap-3">
      <ProviderIcon provider={model.provider} size="default" bare />
      <p className="min-w-0 truncate text-sm font-medium">
        <span className="text-muted-foreground font-normal">{formatProviderName(model.provider)}: </span>
        {model.slug}
      </p>
    </div>
  );
}

export function ProviderCell({ row }: { row: Row<AdminModel> }) {
  return <span className="text-sm">{formatProviderName(row.original.provider)}</span>;
}

export function ContextCell({ row }: { row: Row<AdminModel> }) {
  const ctx = row.original.contextWindow;
  return <span className="text-sm tabular-nums">{(ctx / 1000).toFixed(0)}K</span>;
}

/** One USD/1M price, always 2 decimals → `$3.00`, `$0.50`. null when unpriced (0). */
function fmtUsd(n: number): string | null {
  if (!n) return null;
  return `$${n.toFixed(2)}`;
}

/** Right-aligned price value — faint em-dash when unpriced; `muted` dims secondary (cache). */
function Price({ value, muted }: { value: string | null; muted?: boolean }) {
  return (
    <span className={cn("text-sm tabular-nums", value ? muted && "text-muted-foreground" : "text-muted-foreground/40")}>
      {value ?? "—"}
    </span>
  );
}

export function InputPriceCell({ row }: { row: Row<AdminModel> }) {
  return <Price value={fmtUsd(row.original.inputPrice)} />;
}

export function OutputPriceCell({ row }: { row: Row<AdminModel> }) {
  return <Price value={fmtUsd(row.original.outputPrice)} />;
}

export function CachePriceCell({ row }: { row: Row<AdminModel> }) {
  const { cacheWritePrice, cacheReadPrice } = row.original;
  const w = fmtUsd(cacheWritePrice);
  const r = fmtUsd(cacheReadPrice);
  // Pairs write/read; whole cell is an em-dash when neither is priced.
  const cache = w || r ? `${w ?? "—"} / ${r ?? "—"}` : null;
  return <Price value={cache} muted />;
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
