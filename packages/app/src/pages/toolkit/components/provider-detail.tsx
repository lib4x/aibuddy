import { KeySquare, Link2, Plus, SquarePen, Trash2 } from "lucide-react";
import { useTranslation } from "react-i18next";

import type { ApiKeyInfo, Model } from "@aibuddy/common";

import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";

interface ProviderDetailProps {
  apiKey: ApiKeyInfo;
  models: Model[];
  onAddModel: () => void;
  onEditModel: (model: Model) => void;
  onDeleteModel: (id: string) => void;
}

/**
 * Detail body for a configured provider, rendered in the provider dialog.
 * Identity, the enable switch, and the delete-key action live in the dialog
 * header; this covers credentials and the model table.
 */
export function ProviderDetail({ apiKey, models, onAddModel, onEditModel, onDeleteModel }: ProviderDetailProps) {
  const { t } = useTranslation("toolkit");
  return (
    <div className="space-y-6">
      {/* Credentials — one connection, read top-down: endpoint (Base URL) then
          key. Rows self-label, and no divider between them so they read as a
          single unit rather than two independent settings. */}
      <div className="border-b pb-6">
        <div className="overflow-hidden rounded-lg border">
          {apiKey.baseUrl && (
            <CredentialRow
              icon={<Link2 className="size-4" />}
              label={t("apiKeyForm.baseUrlLabel")}
              value={apiKey.baseUrl}
            />
          )}
          <CredentialRow
            icon={<KeySquare className="size-4" />}
            label={t("apiKeyForm.apiKeyLabel")}
            value={apiKey.maskedKey}
            mono
          />
        </div>
      </div>

      {/* Models */}
      <div>
        <div className="mb-2 flex items-center justify-between">
          <SectionLabel>
            {t("providerCard.models")}
            {models.length > 0 && <span className="ml-1 tabular-nums opacity-60">{models.length}</span>}
          </SectionLabel>
          {models.length > 0 && (
            <Button variant="ghost" size="sm" className="h-6 rounded-sm px-2 text-xs" onClick={onAddModel}>
              <Plus className="mr-1 size-3" />
              {t("providerCard.add")}
            </Button>
          )}
        </div>

        {models.length > 0 ? (
          <div className="overflow-x-auto rounded-md border">
            <div className="min-w-[680px]">
              <ModelTableHeader />
              {models.map((m) => (
                <ModelRow key={m.id} model={m} onEdit={() => onEditModel(m)} onDelete={() => onDeleteModel(m.id)} />
              ))}
            </div>
          </div>
        ) : (
          <Button
            variant="ghost"
            size="sm"
            className="text-muted-foreground h-7 rounded-sm text-xs"
            onClick={onAddModel}
          >
            <Plus className="mr-1 size-3.5" />
            {t("providerCard.addModelForProvider")}
          </Button>
        )}
      </div>
    </div>
  );
}

/** Uppercase section heading, shared by the credentials + models blocks. */
function SectionLabel({ children }: { children: React.ReactNode }) {
  return <span className="text-muted-foreground text-xs font-medium tracking-wide uppercase">{children}</span>;
}

/** One labeled credential (icon chip → uppercase label → value) inside the credentials card. */
function CredentialRow({
  icon,
  label,
  value,
  mono,
}: {
  icon: React.ReactNode;
  label: string;
  value: string;
  mono?: boolean;
}) {
  return (
    <div className="flex items-center gap-3 p-3">
      <div className="bg-muted text-muted-foreground flex size-8 shrink-0 items-center justify-center rounded-sm">
        {icon}
      </div>
      <div className="min-w-0 flex-1">
        <div className="text-muted-foreground text-2xs tracking-wide uppercase">{label}</div>
        <div className={cn("text-foreground/90 truncate text-sm", mono && "font-mono")}>{value}</div>
      </div>
    </div>
  );
}

/** Concrete thinking levels worth surfacing as a badge (excludes off / model-default). */
const THINKING_EFFORTS = new Set(["minimal", "low", "medium", "high", "xhigh"]);
function isThinkingEffort(effort: string): boolean {
  return THINKING_EFFORTS.has(effort);
}

/**
 * Shared grid template so header + rows stay column-aligned.
 * Model | Input | Output | Cache (write/read) | Context | Max out | row actions.
 */
const MODEL_GRID = "grid grid-cols-[minmax(0,1fr)_4.5rem_4.5rem_5.5rem_4.5rem_4.5rem_3.5rem] items-center gap-3";

function ModelTableHeader() {
  const { t } = useTranslation("toolkit");
  return (
    <div className={cn(MODEL_GRID, "text-muted-foreground border-b px-3 py-2.5 text-xs font-medium")}>
      <span>{t("providerCard.colModel")}</span>
      <span className="text-right">{t("providerCard.colInput")}</span>
      <span className="text-right">{t("providerCard.colOutput")}</span>
      <span className="text-right">{t("providerCard.colCache")}</span>
      <span className="text-right">{t("providerCard.colContext")}</span>
      <span className="text-right">{t("providerCard.colMaxOut")}</span>
      <span />
    </div>
  );
}

function ModelRow({ model, onEdit, onDelete }: { model: Model; onEdit: () => void; onDelete: () => void }) {
  const { t } = useTranslation("toolkit");
  const cacheW = fmtUsd(model.cacheWritePrice);
  const cacheR = fmtUsd(model.cacheReadPrice);
  // Cache column pairs write/read; hidden entirely when neither is priced.
  const cache = cacheW || cacheR ? `${cacheW ?? "—"} / ${cacheR ?? "—"}` : null;
  return (
    <div className={cn(MODEL_GRID, "group hover:bg-muted/30 border-b px-3 py-2.5 transition-colors last:border-b-0")}>
      <div className="flex min-w-0 items-center gap-1.5">
        <span className="truncate font-mono text-sm">{model.slug}</span>
        {isThinkingEffort(model.reasoningEffort) && (
          <span className="bg-muted text-muted-foreground text-2xs shrink-0 rounded-sm px-1.5 py-0.5 font-medium">
            {model.reasoningEffort}
          </span>
        )}
      </div>
      <PriceText value={fmtUsd(model.inputPrice)} />
      <PriceText value={fmtUsd(model.outputPrice)} />
      <PriceText value={cache} muted />
      <span className="text-muted-foreground text-right text-xs tabular-nums">
        {formatTokenCount(model.contextWindow)}
      </span>
      <span className="text-muted-foreground text-right text-xs tabular-nums">{formatTokenCount(model.maxOutput)}</span>
      <div className="flex items-center justify-end gap-0.5">
        <Button
          variant="ghost"
          size="sm"
          className="size-6 rounded-sm"
          onClick={onEdit}
          aria-label={t("apiKeys.editModelTitle")}
        >
          <SquarePen className="size-3.5" />
        </Button>
        <Button
          variant="ghost"
          size="sm"
          className="hover:text-destructive size-6 rounded-sm"
          onClick={onDelete}
          aria-label={t("apiKeys.delete")}
        >
          <Trash2 className="size-3.5" />
        </Button>
      </div>
    </div>
  );
}

/** One USD/1M price, always 2 decimals → `$3.00`, `$0.50`. null when unpriced (0). */
function fmtUsd(n: number): string | null {
  if (!n) return null;
  return `$${n.toFixed(2)}`;
}

/** Right-aligned price cell — faint em-dash when unpriced; `muted` dims secondary (cache). */
function PriceText({ value, muted }: { value: string | null; muted?: boolean }) {
  return (
    <span
      className={cn(
        "text-right text-xs tabular-nums",
        value ? (muted ? "text-muted-foreground" : "text-foreground/90") : "text-muted-foreground/40",
      )}
    >
      {value ?? "—"}
    </span>
  );
}

function formatTokenCount(tokens: number): string {
  if (tokens >= 1_000_000) return `${(tokens / 1_000_000).toFixed(tokens % 1_000_000 === 0 ? 0 : 1)}M`;
  if (tokens >= 1_000) return `${(tokens / 1_000).toFixed(tokens % 1_000 === 0 ? 0 : 1)}K`;
  return String(tokens);
}
