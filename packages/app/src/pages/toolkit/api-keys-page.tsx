import { useState } from "react";
import { Key } from "lucide-react";
import { useTranslation } from "react-i18next";

import { providerMetaMap, SUPPORTED_PROVIDERS, type Model, type ProviderMeta } from "@aibuddy/common";

import { cn } from "@/lib/utils";
import { NavPanelHeader } from "@/components/layout/nav-panel-header";
import { PageBreadcrumb } from "@/components/layout/page-breadcrumb";
import { ModelFormDialog, type ModelFormValues } from "@/components/model/model-form-dialog";
import { ProviderIcon } from "@/components/provider-icon";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Skeleton } from "@/components/ui/skeleton";
import { useAddApiKey, useApiKeyList, useRemoveApiKey, useUpdateApiKey } from "@/hooks/queries/use-api-key";
import {
  useAddUserModel,
  useLookupModel,
  useRemoveUserModel,
  useUpdateUserModel,
  useUserModelList,
} from "@/hooks/queries/use-model";

import { AddApiKeyForm } from "./components/add-api-key-form";
import { ProviderCard } from "./components/provider-card";
import { useToolkitStore } from "./store/toolkit-store";

/**
 * API Keys settings — split layout (provider list left, detail right),
 * mirroring `/settings/skills`. Selection lives in {@link useToolkitStore}
 * (`activeProvider`); the list column only selects, while every action
 * (enable toggle, delete, model CRUD, add-key form) lives in the detail panel.
 */
export function ApiKeysPage() {
  const { t } = useTranslation("toolkit");
  const { t: ts } = useTranslation("settings");

  return (
    <div className="flex flex-1 flex-col overflow-hidden">
      <NavPanelHeader
        left={
          <PageBreadcrumb
            items={[{ label: ts("sidebar.title", "Settings"), href: "/settings" }, { label: t("apiKeys.title") }]}
          />
        }
      />
      <div className="min-h-0 flex-1 px-5 pb-4">
        <div className="bg-card flex h-full overflow-hidden rounded-xl border shadow-sm">
          <div className="flex w-64 shrink-0 flex-col border-r">
            <ProviderList />
          </div>
          <div className="min-w-0 flex-1">
            <ProviderDetailPanel />
          </div>
        </div>
      </div>
    </div>
  );
}

// ============================================================================
// List column
// ============================================================================

function StatusDot({ on }: { on: boolean }) {
  return <span className={cn("size-1.5 shrink-0 rounded-full", on ? "bg-green-500" : "bg-muted-foreground/40")} />;
}

function ProviderList() {
  const { t } = useTranslation("toolkit");
  const { data: apiKeys = [], isLoading } = useApiKeyList();
  const activeProvider = useToolkitStore((s) => s.activeProvider);
  const setActiveProvider = useToolkitStore((s) => s.setActiveProvider);

  if (isLoading) {
    return (
      <div className="space-y-1.5 p-3">
        {Array.from({ length: 6 }).map((_, i) => (
          <Skeleton key={i} className="h-7 w-full" />
        ))}
      </div>
    );
  }

  const keyMap = new Map(apiKeys.map((k) => [k.provider, k]));
  const configured = SUPPORTED_PROVIDERS.filter((p) => keyMap.has(p.id));
  const available = SUPPORTED_PROVIDERS.filter((p) => !keyMap.has(p.id));

  if (configured.length === 0 && available.length === 0) {
    return (
      <div className="flex h-40 flex-col items-center justify-center gap-2 px-3 text-center">
        <Key className="text-muted-foreground size-6 opacity-40" />
        <p className="text-muted-foreground text-xs">{t("apiKeys.noProvidersAvailable")}</p>
      </div>
    );
  }

  const renderRow = (provider: ProviderMeta) => {
    const apiKey = keyMap.get(provider.id);
    const isActive = activeProvider === provider.id;
    return (
      <button
        key={provider.id}
        type="button"
        onClick={() => setActiveProvider(provider.id)}
        className={cn(
          "flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm transition-colors",
          isActive ? "bg-accent text-accent-foreground" : "hover:bg-accent/50",
        )}
      >
        <ProviderIcon provider={provider.id} size="sm" />
        <span className="min-w-0 flex-1 truncate">{provider.name}</span>
        {apiKey && <StatusDot on={apiKey.enabled} />}
      </button>
    );
  };

  return (
    <ScrollArea className="min-h-0 flex-1">
      <div className="space-y-4 p-2">
        {configured.length > 0 && (
          <div>
            <p className="text-muted-foreground px-2 pb-1 text-2xs font-medium tracking-wide uppercase">
              {t("sidebar.configured")}
            </p>
            <div className="space-y-0.5">{configured.map(renderRow)}</div>
          </div>
        )}
        {available.length > 0 && (
          <div>
            <p className="text-muted-foreground px-2 pb-1 text-2xs font-medium tracking-wide uppercase">
              {t("apiKeys.availableProviders")}
            </p>
            <div className="space-y-0.5">{available.map(renderRow)}</div>
          </div>
        )}
      </div>
    </ScrollArea>
  );
}

// ============================================================================
// Detail panel
// ============================================================================

function ProviderDetailPanel() {
  const { t } = useTranslation("toolkit");
  const activeProvider = useToolkitStore((s) => s.activeProvider);

  const { data: apiKeys = [] } = useApiKeyList();
  const { data: userModels = [] } = useUserModelList();

  const createApiKey = useAddApiKey();
  const deleteApiKey = useRemoveApiKey();
  const updateApiKey = useUpdateApiKey();
  const createModel = useAddUserModel();
  const updateModel = useUpdateUserModel();
  const deleteModel = useRemoveUserModel();
  const lookupModel = useLookupModel();

  const [showAddModel, setShowAddModel] = useState(false);
  const [editingModel, setEditingModel] = useState<Model | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const provider = activeProvider ? SUPPORTED_PROVIDERS.find((p) => p.id === activeProvider) : null;

  if (!provider) {
    return (
      <div className="flex h-full items-center justify-center">
        <p className="text-muted-foreground text-sm">{t("apiKeys.selectProvider")}</p>
      </div>
    );
  }

  const apiKey = apiKeys.find((k) => k.provider === provider.id);
  const models = userModels.filter((m) => m.provider === provider.id);

  return (
    <div className="flex h-full flex-col">
      <ScrollArea className="min-h-0 flex-1">
        <div className="p-5">
          {apiKey ? (
            <ProviderCard
              provider={provider}
              apiKey={apiKey}
              models={models}
              onToggleEnabled={(enabled) => updateApiKey.mutate({ provider: provider.id, data: { enabled } })}
              onDelete={() => setConfirmDelete(true)}
              onAddModel={() => setShowAddModel(true)}
              onEditModel={setEditingModel}
              onDeleteModel={(id) => deleteModel.mutate(id)}
            />
          ) : (
            <AddKeyBlock provider={provider} onCreateKey={createApiKey} />
          )}
        </div>
      </ScrollArea>

      {/* Edit Model Dialog */}
      {editingModel && (
        <ModelFormDialog
          open
          onOpenChange={() => setEditingModel(null)}
          mode="byok"
          provider={editingModel.provider}
          title={t("apiKeys.editModelTitle")}
          description={t("apiKeys.editModelDescription")}
          initialValues={{
            slug: editingModel.slug,
            name: editingModel.name,
            description: editingModel.description ?? "",
            contextWindow: editingModel.contextWindow,
            maxOutput: editingModel.maxOutput,
            inputPrice: editingModel.inputPrice,
            outputPrice: editingModel.outputPrice,
            reasoningEffort: editingModel.reasoningEffort,
          }}
          submitLabel={t("apiKeys.save")}
          onLookup={(modelId) =>
            new Promise((resolve, reject) => lookupModel.mutate(modelId, { onSuccess: resolve, onError: reject }))
          }
          onSubmit={async (values: ModelFormValues) => {
            await updateModel.mutateAsync({
              id: editingModel.id,
              input: {
                modelId: values.slug,
                displayName: values.name,
                contextWindow: values.contextWindow,
                maxOutput: values.maxOutput,
                inputPrice: values.inputPrice,
                outputPrice: values.outputPrice,
                reasoningEffort: values.reasoningEffort,
              },
            });
          }}
          isSubmitting={updateModel.isPending}
        />
      )}

      {/* Add Model Dialog */}
      {showAddModel && (
        <ModelFormDialog
          open
          onOpenChange={() => setShowAddModel(false)}
          mode="byok"
          provider={provider.id}
          title={`${t("apiKeys.addModelTitle")} — ${providerMetaMap[provider.id]?.name ?? provider.id}`}
          description={t("apiKeys.addModelDescription")}
          onLookup={(modelId) =>
            new Promise((resolve, reject) => lookupModel.mutate(modelId, { onSuccess: resolve, onError: reject }))
          }
          onSubmit={async (values: ModelFormValues) => {
            await createModel.mutateAsync({
              provider: values.provider,
              modelId: values.slug,
              displayName: values.name,
              contextWindow: values.contextWindow,
              maxOutput: values.maxOutput,
              inputPrice: values.inputPrice,
              outputPrice: values.outputPrice,
              reasoningEffort: values.reasoningEffort,
            });
          }}
          isSubmitting={createModel.isPending}
        />
      )}

      {/* Delete Confirmation Dialog */}
      <Dialog open={confirmDelete} onOpenChange={() => setConfirmDelete(false)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("apiKeys.deleteTitle")}</DialogTitle>
            <DialogDescription>{t("apiKeys.deleteDescription", { provider: provider.name })}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirmDelete(false)}>
              {t("apiKeys.cancel")}
            </Button>
            <Button
              variant="destructive"
              disabled={deleteApiKey.isPending}
              onClick={async () => {
                await deleteApiKey.mutateAsync(provider.id);
                setConfirmDelete(false);
              }}
            >
              {deleteApiKey.isPending ? t("apiKeys.deleting") : t("apiKeys.delete")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

/** Unconfigured provider: identity header + inline add-key form. */
function AddKeyBlock({ provider, onCreateKey }: { provider: ProviderMeta; onCreateKey: ReturnType<typeof useAddApiKey> }) {
  const { t } = useTranslation("toolkit");
  return (
    <div className="mx-auto max-w-lg">
      <div className="mb-5 flex items-center gap-3">
        <ProviderIcon provider={provider.id} size="lg" />
        <div>
          <h3 className="font-prose text-sm font-semibold">{provider.name}</h3>
          <p className="text-muted-foreground text-xs">
            {t(`providerDescriptions.${provider.id}`, { defaultValue: t("providerDescriptions._fallback") })}
          </p>
        </div>
      </div>

      <AddApiKeyForm
        key={provider.id}
        provider={provider.id}
        onSubmit={async (input) => {
          await onCreateKey.mutateAsync(input);
        }}
        isSubmitting={onCreateKey.isPending}
      />
    </div>
  );
}
