import { useState } from "react";
import { Icon } from "@iconify/react";
import { useTranslation } from "react-i18next";

import type { ReasoningEffort, UserTier } from "@aibuddy/common";

import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ScrollAreaShadow } from "@/components/ui/scroll-area-shadow";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";

// ============================================================================
// Types
// ============================================================================

export interface ModelFormValues {
  slug: string;
  name: string;
  description: string;
  provider: string;
  gatewayModelId: string;
  contextWindow: number;
  maxOutput: number;
  inputPrice: number;
  outputPrice: number;
  cacheWritePrice: number;
  cacheReadPrice: number;
  threshold: number;
  minTier: UserTier;
  reasoningEffort: ReasoningEffort;
}

export const EMPTY_MODEL_FORM: ModelFormValues = {
  slug: "",
  name: "",
  description: "",
  provider: "",
  gatewayModelId: "",
  contextWindow: 128000,
  maxOutput: 4096,
  inputPrice: 0,
  outputPrice: 0,
  cacheWritePrice: 0,
  cacheReadPrice: 0,
  threshold: 0.8,
  minTier: "free",
  reasoningEffort: "none",
};

export type ModelFormMode = "admin" | "byok";

export interface LookupModelResult {
  slug?: string;
  name?: string;
  description?: string;
  provider?: string;
  gatewayModelId?: string;
  contextWindow?: number;
  maxOutput?: number;
  inputPrice?: number;
  outputPrice?: number;
  cacheWritePrice?: number;
  cacheReadPrice?: number;
  threshold?: number;
}

// ============================================================================
// Helpers
// ============================================================================

/** Derive slug from gatewayModelId: part after last "/" */
function deriveSlug(gatewayModelId: string): string {
  const idx = gatewayModelId.lastIndexOf("/");
  return idx >= 0 ? gatewayModelId.slice(idx + 1) : gatewayModelId;
}

/** Derive provider from gatewayModelId: part before first "/" */
function deriveProvider(gatewayModelId: string): string {
  const idx = gatewayModelId.indexOf("/");
  return idx >= 0 ? gatewayModelId.slice(0, idx) : gatewayModelId;
}

/** Auto-generate display name from model ID */
function autoDisplayName(id: string): string {
  return id
    .split(/[-_.]/)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(" ");
}

// ============================================================================
// ModelFormFields — shared form body
// ============================================================================

interface ModelFormFieldsProps {
  form: ModelFormValues;
  set: (key: string, value: string | number) => void;
  mode: ModelFormMode;
}

function ModelFormFields({ form, set, mode }: ModelFormFieldsProps) {
  const { t } = useTranslation("model");
  const isAdmin = mode === "admin";

  const handleGatewayModelIdChange = (value: string) => {
    set("gatewayModelId", value);
    if (value.includes("/")) {
      set("slug", deriveSlug(value));
      set("provider", deriveProvider(value));
    }
  };

  const handleSlugChange = (value: string) => {
    set("slug", value);
    if (!form.name || form.name === autoDisplayName(form.slug)) {
      set("name", autoDisplayName(value));
    }
  };

  return (
    <div className="space-y-4">
      {/* Basic Info */}
      <div>
        <p className="text-muted-foreground mb-2 text-xs font-medium tracking-wide uppercase">{t("basicInfo")}</p>
        <div className={`grid gap-3 ${isAdmin ? "grid-cols-3" : "grid-cols-2"}`}>
          <div className="space-y-1.5">
            <Label className="text-xs">{t("modelSlug")}</Label>
            <Input
              aria-label={t("modelSlug")}
              placeholder="e.g. claude-sonnet-4.5"
              value={form.slug}
              onChange={(e) => handleSlugChange(e.target.value)}
            />
          </div>
          <div className="space-y-1.5">
            <Label className="text-xs">{t("displayName")}</Label>
            <Input
              aria-label={t("displayName")}
              placeholder="Claude Sonnet 4.5"
              value={form.name}
              onChange={(e) => set("name", e.target.value)}
            />
          </div>
          {isAdmin && (
            <div className="space-y-1.5">
              <Label className="text-xs">{t("gatewayModelId")}</Label>
              <Input
                aria-label={t("gatewayModelId")}
                placeholder="openai/gpt-5-turbo"
                value={form.gatewayModelId}
                onChange={(e) => handleGatewayModelIdChange(e.target.value)}
              />
            </div>
          )}
        </div>
      </div>

      {/* Description */}
      <div className="space-y-1.5">
        <Label className="text-xs">{t("description")}</Label>
        <Textarea
          aria-label={t("description")}
          placeholder={t("descriptionPlaceholder")}
          rows={2}
          value={form.description}
          onChange={(e) => set("description", e.target.value)}
        />
      </div>

      {/* Provider (admin only) */}
      {isAdmin && (
        <div>
          <p className="text-muted-foreground mb-2 text-xs font-medium tracking-wide uppercase">{t("provider")}</p>
          <div className="grid grid-cols-3 gap-3">
            <div className="space-y-1.5">
              <Label className="text-xs">{t("providerSlug")}</Label>
              <Input
                aria-label={t("providerSlug")}
                placeholder="openai"
                value={form.provider}
                onChange={(e) => set("provider", e.target.value)}
              />
            </div>
          </div>
        </div>
      )}

      {/* Specs & Pricing */}
      <div>
        <p className="text-muted-foreground mb-2 text-xs font-medium tracking-wide uppercase">{t("specsAndPricing")}</p>
        <div className={`grid gap-3 ${isAdmin ? "grid-cols-3" : "grid-cols-2"}`}>
          <div className="space-y-1.5">
            <Label className="text-xs">{t("contextWindow")}</Label>
            <Input
              aria-label={t("contextWindow")}
              type="number"
              value={form.contextWindow}
              onChange={(e) => set("contextWindow", Number(e.target.value))}
            />
          </div>
          <div className="space-y-1.5">
            <Label className="text-xs">{t("maxOutput")}</Label>
            <Input
              aria-label={t("maxOutput")}
              type="number"
              value={form.maxOutput}
              onChange={(e) => set("maxOutput", Number(e.target.value))}
            />
          </div>
          {isAdmin && (
            <div className="space-y-1.5">
              <Label className="text-xs">{t("threshold")}</Label>
              <Input
                aria-label={t("threshold")}
                type="number"
                step="0.05"
                min={0}
                max={1}
                value={form.threshold}
                onChange={(e) => set("threshold", Number(e.target.value))}
              />
            </div>
          )}
          <div className="space-y-1.5">
            <Label className="text-xs">{t("inputPrice")}</Label>
            <Input
              aria-label={t("inputPrice")}
              type="number"
              step="0.01"
              value={form.inputPrice}
              onChange={(e) => set("inputPrice", Number(e.target.value))}
            />
          </div>
          <div className="space-y-1.5">
            <Label className="text-xs">{t("outputPrice")}</Label>
            <Input
              aria-label={t("outputPrice")}
              type="number"
              step="0.01"
              value={form.outputPrice}
              onChange={(e) => set("outputPrice", Number(e.target.value))}
            />
          </div>
          {/* 缓存定价 —— 命中缓存(读)通常远低于输入价,写入(创建)略高于输入价。留 0 表示未设置,
              成本计算(computeCost)会回退到 input 价的倍数默认。 */}
          <div className="space-y-1.5">
            <Label className="text-xs">{t("cacheWritePrice")}</Label>
            <Input
              aria-label={t("cacheWritePrice")}
              type="number"
              step="0.01"
              value={form.cacheWritePrice}
              onChange={(e) => set("cacheWritePrice", Number(e.target.value))}
            />
          </div>
          <div className="space-y-1.5">
            <Label className="text-xs">{t("cacheReadPrice")}</Label>
            <Input
              aria-label={t("cacheReadPrice")}
              type="number"
              step="0.01"
              value={form.cacheReadPrice}
              onChange={(e) => set("cacheReadPrice", Number(e.target.value))}
            />
          </div>
          {/* 思考档位 —— 模型属性。"none" = 不思考;"provider-default" = 跟随模型默认;其余指定 effort。 */}
          <div className="space-y-1.5">
            <Label className="text-xs">{t("reasoningEffort")}</Label>
            <Select value={form.reasoningEffort} onValueChange={(v) => set("reasoningEffort", v)}>
              <SelectTrigger aria-label={t("reasoningEffort")} className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent matchTriggerWidth>
                <SelectItem value="none">{t("reasoningEffortNone")}</SelectItem>
                <SelectItem value="provider-default">{t("reasoningEffortDefault")}</SelectItem>
                <SelectItem value="minimal">minimal</SelectItem>
                <SelectItem value="low">low</SelectItem>
                <SelectItem value="medium">medium</SelectItem>
                <SelectItem value="high">high</SelectItem>
                <SelectItem value="xhigh">xhigh</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </div>
      </div>
    </div>
  );
}

// ============================================================================
// ModelFormDialog — shared dialog for add/edit model
// ============================================================================

export interface ModelFormDialogProps {
  /** Match the surrounding resource dialog when used in a multi-step flow. */
  contentClassName?: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  mode: ModelFormMode;
  /** Title override — defaults to i18n key based on mode */
  title?: string;
  /** Description override */
  description?: string;
  /** Preset provider (BYOK mode — locks the provider field) */
  provider?: string;
  /** Initial form values (for edit scenarios) */
  initialValues?: Partial<ModelFormValues>;
  /** Lookup handler — called when user clicks Fetch. If omitted, lookup bar is hidden. */
  onLookup?: (modelId: string) => Promise<LookupModelResult>;
  /** Lookup placeholder override */
  lookupPlaceholder?: string;
  /** Submit handler */
  onSubmit: (values: ModelFormValues) => Promise<void>;
  /** Submit button label override */
  submitLabel?: string;
  /** Whether submission is in progress */
  isSubmitting?: boolean;
}

export function ModelFormDialog({
  contentClassName,
  open,
  onOpenChange,
  mode,
  title: titleOverride,
  description: descOverride,
  provider: presetProvider,
  initialValues,
  onLookup,
  lookupPlaceholder: lookupPlaceholderOverride,
  onSubmit,
  submitLabel: submitLabelOverride,
  isSubmitting = false,
}: ModelFormDialogProps) {
  const { t } = useTranslation("model");

  const defaultValues: ModelFormValues = {
    ...EMPTY_MODEL_FORM,
    ...(presetProvider && { provider: presetProvider }),
    ...initialValues,
  };

  const [form, setForm] = useState<ModelFormValues>({ ...defaultValues });
  const [lookupId, setLookupId] = useState("");
  const [lookupPending, setLookupPending] = useState(false);
  const [lookupError, setLookupError] = useState<string | null>(null);

  const set = (key: string, value: string | number) => setForm((prev) => ({ ...prev, [key]: value }));

  // Reset form when dialog opens
  const handleOpenChange = (v: boolean) => {
    if (v) {
      setForm({ ...defaultValues });
      setLookupId("");
      setLookupError(null);
    }
    onOpenChange(v);
  };

  const handleLookup = async () => {
    if (!lookupId.trim() || !onLookup) return;
    setLookupPending(true);
    setLookupError(null);
    try {
      const data = await onLookup(lookupId.trim());
      setForm((prev) => ({
        ...prev,
        slug: data.slug ?? prev.slug,
        name: data.name ?? prev.name,
        description: data.description ?? prev.description,
        provider: presetProvider ?? data.provider ?? prev.provider,
        gatewayModelId: data.gatewayModelId ?? prev.gatewayModelId,
        contextWindow: data.contextWindow ?? prev.contextWindow,
        maxOutput: data.maxOutput ?? prev.maxOutput,
        inputPrice: data.inputPrice ?? prev.inputPrice,
        outputPrice: data.outputPrice ?? prev.outputPrice,
        cacheWritePrice: data.cacheWritePrice ?? prev.cacheWritePrice,
        cacheReadPrice: data.cacheReadPrice ?? prev.cacheReadPrice,
        threshold: data.threshold ?? prev.threshold,
      }));
    } catch (err) {
      setLookupError(err instanceof Error ? err.message : "Lookup failed");
    } finally {
      setLookupPending(false);
    }
  };

  const handleSubmit = async () => {
    await onSubmit(form);
    handleOpenChange(false);
  };

  const canSubmit =
    mode === "admin"
      ? form.slug && form.name && form.provider && form.gatewayModelId
      : form.slug && form.name && form.provider;

  const title = titleOverride ?? t("addModelTitle");
  const description = descOverride ?? t("addModelDescription");
  const submitLabel = submitLabelOverride ?? t("create");
  const lookupPlaceholder = lookupPlaceholderOverride ?? t("lookupPlaceholder");

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className={cn("max-h-[85vh] grid-rows-[auto_1fr_auto] sm:max-w-3xl", contentClassName)}>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>

        <ScrollAreaShadow className="-mx-6 min-h-0" enableStartShadow={false}>
          <div className="space-y-4 px-6">
            {/* Lookup bar */}
            {onLookup && (
              <>
                <div className="flex items-center gap-2">
                  <Input
                    aria-label={lookupPlaceholder}
                    placeholder={lookupPlaceholder}
                    value={lookupId}
                    onChange={(e) => setLookupId(e.target.value)}
                    onKeyDown={(e) => e.key === "Enter" && void handleLookup()}
                    className="flex-1"
                  />
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => void handleLookup()}
                    disabled={!lookupId.trim() || lookupPending}
                  >
                    {lookupPending ? (
                      <Icon icon="mdi:loading" className="size-4 animate-spin" />
                    ) : (
                      <Icon icon="mdi:cloud-download-outline" className="size-4" />
                    )}
                    {t("fetch")}
                  </Button>
                </div>
                {lookupError && <p className="text-destructive text-xs">{lookupError}</p>}
              </>
            )}

            <ModelFormFields form={form} set={set} mode={mode} />
          </div>
        </ScrollAreaShadow>

        <DialogFooter>
          <Button variant="outline" onClick={() => handleOpenChange(false)}>
            {t("cancel")}
          </Button>
          <Button onClick={() => void handleSubmit()} disabled={!canSubmit || isSubmitting}>
            {isSubmitting && <Icon icon="mdi:loading" className="size-3.5 animate-spin" />}
            {submitLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
