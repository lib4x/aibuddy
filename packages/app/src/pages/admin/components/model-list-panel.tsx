import { useState } from "react";
import { Icon } from "@iconify/react";
import { SquarePen, Trash2 } from "lucide-react";
import { useTranslation } from "react-i18next";

import type { Model } from "@zapvol/common";
import { formatProviderName } from "@zapvol/common";

import { Badge } from "@/components/ui/badge";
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
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import {
  useAdminCreateModel,
  useAdminDeleteModel,
  useAdminLookupModel,
  useAdminUpdateModel,
} from "@/hooks/queries/use-admin";

// ============================================================================
// Admin model type (extends Model with server-internal fields)
// ============================================================================

export interface AdminModel extends Model {
  gatewayModelId: string;
  enabled: boolean;
  sortOrder: number;
}

// ============================================================================
// Form types & defaults
// ============================================================================

interface ModelFormValues {
  slug: string;
  name: string;
  description: string;
  provider: string;
  gatewayModelId: string;
  contextWindow: number;
  maxOutput: number;
  inputPrice: number;
  outputPrice: number;
  threshold: number;
  minTier: "lite" | "pro" | "ultra";
}

const EMPTY_FORM: ModelFormValues = {
  slug: "",
  name: "",
  description: "",
  provider: "",
  gatewayModelId: "",
  contextWindow: 128000,
  maxOutput: 4096,
  inputPrice: 0,
  outputPrice: 0,
  threshold: 0.8,
  minTier: "pro",
};

function toFormValues(model: AdminModel): ModelFormValues {
  return {
    slug: model.slug,
    name: model.name,
    description: model.description ?? "",
    provider: model.provider,
    gatewayModelId: model.gatewayModelId,
    contextWindow: model.contextWindow,
    maxOutput: model.maxOutput,
    inputPrice: model.inputPrice,
    outputPrice: model.outputPrice,
    threshold: model.threshold,
    minTier: model.minTier,
  };
}

// ============================================================================
// Model Form Fields (shared)
// ============================================================================

/** Derive slug from gatewayModelId: take the part after "/" */
function deriveSlug(gatewayModelId: string): string {
  const idx = gatewayModelId.lastIndexOf("/");
  return idx >= 0 ? gatewayModelId.slice(idx + 1) : gatewayModelId;
}

/** Derive provider from gatewayModelId: take the part before "/" */
function deriveProvider(gatewayModelId: string): string {
  const idx = gatewayModelId.indexOf("/");
  return idx >= 0 ? gatewayModelId.slice(0, idx) : gatewayModelId;
}

function ModelFormFields({
  form,
  set,
  isEdit: _isEdit,
}: {
  form: ModelFormValues;
  set: (key: string, value: string | number) => void;
  isEdit: boolean;
}) {
  const { t } = useTranslation("admin");

  /** Auto-derive slug and provider when gatewayModelId changes */
  const handleGatewayModelIdChange = (value: string) => {
    set("gatewayModelId", value);
    if (value.includes("/")) {
      set("slug", deriveSlug(value));
      set("provider", deriveProvider(value));
    }
  };
  return (
    <div className="space-y-4">
      {/* Basic Info */}
      <div>
        <p className="text-muted-foreground mb-2 text-xs font-medium tracking-wide uppercase">
          {t("models.basicInfo")}
        </p>
        <div className="grid grid-cols-3 gap-3">
          <div className="space-y-1.5">
            <Label className="text-xs">{t("models.modelSlug")}</Label>
            <Input
              aria-label={t("models.modelSlug")}
              placeholder="e.g. gpt-5-turbo"
              value={form.slug}
              onChange={(e) => set("slug", e.target.value)}
            />
          </div>
          <div className="space-y-1.5">
            <Label className="text-xs">{t("models.displayName")}</Label>
            <Input
              aria-label={t("models.displayName")}
              placeholder="GPT-5 Turbo"
              value={form.name}
              onChange={(e) => set("name", e.target.value)}
            />
          </div>
          <div className="space-y-1.5">
            <Label className="text-xs">{t("models.gatewayModelId")}</Label>
            <Input
              aria-label={t("models.gatewayModelId")}
              placeholder="openai/gpt-5-turbo"
              value={form.gatewayModelId}
              onChange={(e) => handleGatewayModelIdChange(e.target.value)}
            />
          </div>
        </div>
      </div>

      {/* Description */}
      <div className="space-y-1.5">
        <Label className="text-xs">{t("models.descriptionLabel")}</Label>
        <Textarea
          aria-label={t("models.descriptionLabel")}
          placeholder={t("models.descriptionPlaceholder")}
          rows={2}
          value={form.description}
          onChange={(e) => set("description", e.target.value)}
        />
      </div>

      {/* Provider */}
      <div>
        <p className="text-muted-foreground mb-2 text-xs font-medium tracking-wide uppercase">{t("models.provider")}</p>
        <div className="grid grid-cols-3 gap-3">
          <div className="space-y-1.5">
            <Label className="text-xs">{t("models.providerSlug")}</Label>
            <Input
              aria-label={t("models.providerSlug")}
              placeholder="openai"
              value={form.provider}
              onChange={(e) => set("provider", e.target.value)}
            />
          </div>
          <div className="space-y-1.5">
            <Label className="text-xs">{t("models.minTier")}</Label>
            <Select value={form.minTier} onValueChange={(v) => set("minTier", v)}>
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="lite">{t("users.tierLite")}</SelectItem>
                <SelectItem value="pro">{t("users.tierPro")}</SelectItem>
                <SelectItem value="ultra">{t("users.tierUltra")}</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </div>
      </div>

      {/* Specs & Pricing */}
      <div>
        <p className="text-muted-foreground mb-2 text-xs font-medium tracking-wide uppercase">
          {t("models.specsAndPricing")}
        </p>
        <div className="grid grid-cols-3 gap-3">
          <div className="space-y-1.5">
            <Label className="text-xs">{t("models.contextWindow")}</Label>
            <Input
              aria-label={t("models.contextWindow")}
              type="number"
              value={form.contextWindow}
              onChange={(e) => set("contextWindow", Number(e.target.value))}
            />
          </div>
          <div className="space-y-1.5">
            <Label className="text-xs">{t("models.maxOutput")}</Label>
            <Input
              aria-label={t("models.maxOutput")}
              type="number"
              value={form.maxOutput}
              onChange={(e) => set("maxOutput", Number(e.target.value))}
            />
          </div>
          <div className="space-y-1.5">
            <Label className="text-xs">{t("models.threshold")}</Label>
            <Input
              aria-label={t("models.threshold")}
              type="number"
              step="0.05"
              min={0}
              max={1}
              value={form.threshold}
              onChange={(e) => set("threshold", Number(e.target.value))}
            />
          </div>
          <div className="space-y-1.5">
            <Label className="text-xs">{t("models.inputPrice")}</Label>
            <Input
              aria-label={t("models.inputPrice")}
              type="number"
              step="0.01"
              value={form.inputPrice}
              onChange={(e) => set("inputPrice", Number(e.target.value))}
            />
          </div>
          <div className="space-y-1.5">
            <Label className="text-xs">{t("models.outputPrice")}</Label>
            <Input
              aria-label={t("models.outputPrice")}
              type="number"
              step="0.01"
              value={form.outputPrice}
              onChange={(e) => set("outputPrice", Number(e.target.value))}
            />
          </div>
        </div>
      </div>
    </div>
  );
}

// ============================================================================
// Add Model Dialog
// ============================================================================

export function AddModelDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (v: boolean) => void }) {
  const { t } = useTranslation("admin");
  const createModel = useAdminCreateModel();
  const lookupModel = useAdminLookupModel();
  const [form, setForm] = useState<ModelFormValues>({ ...EMPTY_FORM });
  const [lookupId, setLookupId] = useState("");

  const set = (key: string, value: string | number) => setForm((prev) => ({ ...prev, [key]: value }));

  const handleLookup = () => {
    if (!lookupId.trim()) return;
    lookupModel.mutate(lookupId.trim(), {
      onSuccess: (data: Record<string, unknown>) => {
        setForm({
          slug: (data.slug as string) ?? "",
          name: (data.name as string) ?? "",
          description: (data.description as string) ?? "",
          provider: (data.provider as string) ?? "",
          gatewayModelId: (data.gatewayModelId as string) ?? "",
          contextWindow: (data.contextWindow as number) ?? 128000,
          maxOutput: (data.maxOutput as number) ?? 4096,
          inputPrice: (data.inputPrice as number) ?? 0,
          outputPrice: (data.outputPrice as number) ?? 0,
          threshold: (data.threshold as number) ?? 0.8,
          minTier: "pro",
        });
      },
    });
  };

  const handleCreate = () => {
    createModel.mutate(
      { ...form, providers: [form.provider], capabilities: { tools: true } },
      {
        onSuccess: () => {
          onOpenChange(false);
          setForm({ ...EMPTY_FORM });
          setLookupId("");
        },
      },
    );
  };

  const canSubmit = form.slug && form.name && form.provider && form.gatewayModelId;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>{t("models.addModelTitle")}</DialogTitle>
          <DialogDescription>{t("models.addModelDescription")}</DialogDescription>
        </DialogHeader>

        {/* Lookup bar */}
        <div className="flex items-center gap-2">
          <Input
            aria-label={t("models.lookupPlaceholder")}
            placeholder={t("models.lookupPlaceholder")}
            value={lookupId}
            onChange={(e) => setLookupId(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && handleLookup()}
            className="flex-1"
          />
          <Button
            variant="secondary"
            size="sm"
            onClick={handleLookup}
            disabled={!lookupId.trim() || lookupModel.isPending}
          >
            {lookupModel.isPending ? (
              <Icon icon="mdi:loading" className="size-4 animate-spin" />
            ) : (
              <Icon icon="mdi:cloud-download-outline" className="size-4" />
            )}
            {t("models.fetch")}
          </Button>
        </div>
        {lookupModel.isError && <p className="text-destructive text-xs">{lookupModel.error.message}</p>}

        <ModelFormFields form={form} set={set} isEdit={false} />
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            {t("models.cancel")}
          </Button>
          <Button onClick={handleCreate} disabled={!canSubmit || createModel.isPending}>
            {createModel.isPending && <Icon icon="mdi:loading" className="size-3.5 animate-spin" />}
            {t("models.create")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ============================================================================
// Edit Model Dialog
// ============================================================================

function EditModelDialog({
  model,
  open,
  onOpenChange,
}: {
  model: AdminModel;
  open: boolean;
  onOpenChange: (v: boolean) => void;
}) {
  const { t } = useTranslation("admin");
  const updateModel = useAdminUpdateModel();
  const lookupModel = useAdminLookupModel();
  const [form, setForm] = useState<ModelFormValues>(() => toFormValues(model));
  const [syncId, setSyncId] = useState(model.gatewayModelId || `${model.provider}/${model.slug}`);

  const set = (key: string, value: string | number) => setForm((prev) => ({ ...prev, [key]: value }));

  const handleSync = () => {
    if (!syncId.trim()) return;
    lookupModel.mutate(syncId.trim(), {
      onSuccess: (data: Record<string, unknown>) => {
        setForm((prev) => ({
          ...prev,
          name: (data.name as string) ?? prev.name,
          description: (data.description as string) ?? prev.description,
          contextWindow: (data.contextWindow as number) ?? prev.contextWindow,
          maxOutput: (data.maxOutput as number) ?? prev.maxOutput,
          inputPrice: (data.inputPrice as number) ?? prev.inputPrice,
          outputPrice: (data.outputPrice as number) ?? prev.outputPrice,
        }));
      },
    });
  };

  const handleSave = () => {
    updateModel.mutate({ id: model.id, data: { ...form } }, { onSuccess: () => onOpenChange(false) });
  };

  const canSubmit = form.name && form.provider && form.gatewayModelId;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>{t("models.editModelTitle")}</DialogTitle>
          <DialogDescription>{t("models.editModelDescription")}</DialogDescription>
        </DialogHeader>

        {/* Sync bar */}
        <div className="flex items-center gap-2">
          <Input
            aria-label={t("models.lookupPlaceholder")}
            placeholder={t("models.lookupPlaceholder")}
            value={syncId}
            onChange={(e) => setSyncId(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && handleSync()}
            className="flex-1"
          />
          <Button variant="secondary" size="sm" onClick={handleSync} disabled={!syncId.trim() || lookupModel.isPending}>
            {lookupModel.isPending ? (
              <Icon icon="mdi:loading" className="size-4 animate-spin" />
            ) : (
              <Icon icon="mdi:cloud-download-outline" className="size-4" />
            )}
            {t("models.fetch")}
          </Button>
        </div>
        {lookupModel.isError && <p className="text-destructive text-xs">{lookupModel.error.message}</p>}

        <ModelFormFields form={form} set={set} isEdit />
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            {t("models.cancel")}
          </Button>
          <Button onClick={handleSave} disabled={!canSubmit || updateModel.isPending}>
            {updateModel.isPending && <Icon icon="mdi:loading" className="size-3.5 animate-spin" />}
            {t("models.save")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ============================================================================
// Model Row
// ============================================================================

const PROVIDER_ICONS: Record<string, string> = {
  openai: "simple-icons:openai",
  anthropic: "simple-icons:anthropic",
  google: "simple-icons:google",
  meta: "simple-icons:meta",
  mistral: "ri:sparkling-2-fill",
  deepseek: "ri:sparkling-2-fill",
};

function ModelRow({ model }: { model: AdminModel }) {
  const { t } = useTranslation("admin");
  const updateModel = useAdminUpdateModel();
  const deleteModel = useAdminDeleteModel();
  const [editOpen, setEditOpen] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const handleToggleEnabled = (enabled: boolean) => {
    updateModel.mutate({ id: model.id, data: { enabled } });
  };

  const handleDelete = () => {
    deleteModel.mutate(model.id, { onSuccess: () => setConfirmDelete(false) });
  };

  const tierColors: Record<string, string> = {
    lite: "text-green-600",
    pro: "text-blue-600",
    ultra: "text-purple-600",
  };

  const providerIcon = PROVIDER_ICONS[model.provider] ?? "mdi:cube-outline";

  return (
    <>
      <div className="flex items-center justify-between py-4">
        <div className="flex items-center gap-3.5">
          <div className="bg-muted flex size-10 items-center justify-center rounded-xl">
            <Icon icon={providerIcon} className="size-5" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <p className="text-sm font-semibold">{model.name}</p>
              <Badge variant="outline" className={`text-[10px] ${tierColors[model.minTier] ?? ""}`}>
                {model.minTier}
              </Badge>
              {!model.enabled && (
                <Badge variant="secondary" className="text-[10px]">
                  {t("models.disabled")}
                </Badge>
              )}
            </div>
            <p className="text-muted-foreground mt-0.5 text-xs">
              {formatProviderName(model.provider)} · {(model.contextWindow / 1000).toFixed(0)}K ctx · $
              {model.inputPrice} / ${model.outputPrice}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <Button
            variant="ghost"
            size="icon-sm"
            className="text-destructive hover:text-destructive"
            onClick={() => setConfirmDelete(true)}
          >
            <Trash2 className="size-4" />
          </Button>
          <Button variant="ghost" size="icon-sm" className="text-muted-foreground" onClick={() => setEditOpen(true)}>
            <SquarePen className="size-4" />
          </Button>
          <Switch checked={model.enabled} onCheckedChange={handleToggleEnabled} disabled={updateModel.isPending} />
        </div>
      </div>

      {/* Edit dialog */}
      <EditModelDialog model={model} open={editOpen} onOpenChange={setEditOpen} />

      {/* Delete confirmation */}
      <Dialog open={confirmDelete} onOpenChange={setConfirmDelete}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("models.deleteTitle")}</DialogTitle>
            <DialogDescription>
              {t("models.deleteDescription", { name: model.name, slug: model.slug })}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirmDelete(false)}>
              {t("models.cancel")}
            </Button>
            <Button variant="destructive" onClick={handleDelete} disabled={deleteModel.isPending}>
              {deleteModel.isPending && <Icon icon="mdi:loading" className="size-3.5 animate-spin" />}
              {t("models.delete")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

// ============================================================================
// Main Panel
// ============================================================================

export function ModelListPanel({ models }: { models: AdminModel[] }) {
  const sorted = [...models].sort((a, b) => a.sortOrder - b.sortOrder);

  return (
    <div className="border-border rounded-xl border">
      <div className="divide-border divide-y px-5">
        {sorted.map((model) => (
          <ModelRow key={model.id} model={model} />
        ))}
      </div>
    </div>
  );
}
