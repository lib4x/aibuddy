import { useState } from "react";
import { KeyRound, Trash2 } from "lucide-react";
import { useTranslation } from "react-i18next";

import { providerMetaMap, SUPPORTED_PROVIDERS, type Model, type ProviderMeta } from "@aibuddy/common";

import { cn } from "@/lib/utils";
import { NavPanelHeader } from "@/components/layout/nav-panel-header";
import { RailGroup, RailItem } from "@/components/layout/nav-rail";
import { PageBreadcrumb } from "@/components/layout/page-breadcrumb";
import { PanelCard } from "@/components/layout/panel-card";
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
import { Switch } from "@/components/ui/switch";
import { useAddApiKey, useApiKeyList, useRemoveApiKey, useUpdateApiKey } from "@/hooks/queries/use-api-key";
import {
  useAddUserModel,
  useLookupModel,
  useRemoveUserModel,
  useUpdateUserModel,
  useUserModelList,
} from "@/hooks/queries/use-model";

import { AddApiKeyForm } from "./components/add-api-key-form";
import { ProviderDetail } from "./components/provider-detail";
import { useToolkitStore } from "./store/toolkit-store";

/**
 * Provider keys settings — mirrors the Knowledge page shell: one bordered card
 * with a left provider rail and a right detail pane (no floating overlay). The
 * rail selects; the pane shows the selected provider's key + models, or an
 * inline add-key form when it has none. Selection lives in {@link useToolkitStore}.
 */
export function ApiKeysPage() {
  const { t } = useTranslation("toolkit");
  const { t: ts } = useTranslation("settings");

  const { data: apiKeys = [], isLoading } = useApiKeyList();
  const { data: userModels = [] } = useUserModelList();
  const activeProvider = useToolkitStore((s) => s.activeProvider);
  const setActiveProvider = useToolkitStore((s) => s.setActiveProvider);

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

  const keyMap = new Map(apiKeys.map((k) => [k.provider, k]));
  const configured = SUPPORTED_PROVIDERS.filter((p) => keyMap.has(p.id));
  const available = SUPPORTED_PROVIDERS.filter((p) => !keyMap.has(p.id));

  const provider = activeProvider ? (SUPPORTED_PROVIDERS.find((p) => p.id === activeProvider) ?? null) : null;
  const apiKey = provider ? keyMap.get(provider.id) : undefined;
  const models = provider ? userModels.filter((m) => m.provider === provider.id) : [];

  return (
    <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
      <NavPanelHeader
        left={
          <div className="flex items-baseline gap-2.5">
            <PageBreadcrumb
              items={[{ label: ts("sidebar.title", "Settings"), href: "/settings" }, { label: t("apiKeys.title") }]}
            />
            {apiKeys.length > 0 && (
              <span className="text-muted-foreground text-xs tabular-nums">
                {t("apiKeys.summaryConfigured", { count: apiKeys.length })}
              </span>
            )}
          </div>
        }
      />

      <PanelCard>
        {/* Provider rail — configured first, then available to add */}
        <aside className="border-border/70 w-60 shrink-0 overflow-y-auto border-r px-3 py-6">
          {isLoading ? (
            <div className="space-y-2 px-1">
              {Array.from({ length: 6 }).map((_, i) => (
                <Skeleton key={i} className="h-8 w-full" />
              ))}
            </div>
          ) : (
            <div className="flex flex-col gap-4">
              {configured.length > 0 && (
                <RailGroup label={t("sidebar.configured")}>
                  {configured.map((p) => (
                    <ProviderRailItem
                      key={p.id}
                      provider={p}
                      active={activeProvider === p.id}
                      enabled={keyMap.get(p.id)?.enabled ?? false}
                      count={userModels.filter((m) => m.provider === p.id).length}
                      onClick={() => setActiveProvider(p.id)}
                    />
                  ))}
                </RailGroup>
              )}
              <RailGroup label={t("apiKeys.availableProviders")}>
                {available.map((p) => (
                  <ProviderRailItem
                    key={p.id}
                    provider={p}
                    active={activeProvider === p.id}
                    onClick={() => setActiveProvider(p.id)}
                  />
                ))}
              </RailGroup>
            </div>
          )}
        </aside>

        {/* Detail pane */}
        <ScrollArea className="min-w-0 flex-1">
          {provider ? (
            <div className="px-8 py-10">
              <div className="mx-auto w-full max-w-4xl">
                <header className="mb-6 flex items-center gap-3">
                  <ProviderIcon provider={provider.id} size="lg" />
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-semibold">{provider.name}</div>
                    <p className="text-muted-foreground text-xs">
                      {t(`providerDescriptions.${provider.id}`, {
                        defaultValue: t("providerDescriptions._fallback"),
                      })}
                    </p>
                  </div>
                  {apiKey && (
                    <div className="flex items-center gap-1.5">
                      <Switch
                        checked={apiKey.enabled}
                        onCheckedChange={(enabled) => updateApiKey.mutate({ provider: provider.id, data: { enabled } })}
                      />
                      <Button
                        variant="ghost"
                        size="icon"
                        className="text-muted-foreground hover:text-destructive size-8 rounded-sm"
                        aria-label={t("providerCard.deleteKey")}
                        title={t("providerCard.deleteKey")}
                        onClick={() => setConfirmDelete(true)}
                      >
                        <Trash2 className="size-4" />
                      </Button>
                    </div>
                  )}
                </header>

                {apiKey ? (
                  <ProviderDetail
                    apiKey={apiKey}
                    models={models}
                    onAddModel={() => setShowAddModel(true)}
                    onEditModel={setEditingModel}
                    onDeleteModel={(id) => deleteModel.mutate(id)}
                  />
                ) : (
                  <AddApiKeyForm
                    key={provider.id}
                    provider={provider.id}
                    onSubmit={async (input) => {
                      await createApiKey.mutateAsync(input);
                    }}
                    isSubmitting={createApiKey.isPending}
                  />
                )}
              </div>
            </div>
          ) : (
            <div className="flex h-full min-h-80 flex-col items-center justify-center gap-2 p-6 text-center">
              <KeyRound className="text-muted-foreground/40 size-7" />
              <p className="text-muted-foreground text-sm">{t("apiKeys.selectProvider")}</p>
            </div>
          )}
        </ScrollArea>
      </PanelCard>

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
            cacheWritePrice: editingModel.cacheWritePrice,
            cacheReadPrice: editingModel.cacheReadPrice,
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
                cacheWritePrice: values.cacheWritePrice,
                cacheReadPrice: values.cacheReadPrice,
                reasoningEffort: values.reasoningEffort,
              },
            });
          }}
          isSubmitting={updateModel.isPending}
        />
      )}

      {/* Add Model Dialog */}
      {showAddModel && provider && (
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
              cacheWritePrice: values.cacheWritePrice,
              cacheReadPrice: values.cacheReadPrice,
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
            <DialogDescription>{t("apiKeys.deleteDescription", { provider: provider?.name ?? "" })}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirmDelete(false)}>
              {t("apiKeys.cancel")}
            </Button>
            <Button
              variant="destructive"
              disabled={deleteApiKey.isPending}
              onClick={async () => {
                if (!provider) return;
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

// ---------------------------------------------------------------------------

function ProviderRailItem({
  provider,
  active,
  enabled,
  count,
  onClick,
}: {
  provider: ProviderMeta;
  active: boolean;
  /** Present only for configured providers (drives the status dot + model count). */
  enabled?: boolean;
  count?: number;
  onClick: () => void;
}) {
  return (
    <RailItem
      active={active}
      onClick={onClick}
      leading={<ProviderIcon provider={provider.id} size="sm" className="size-5" />}
      trailing={
        enabled != null ? (
          <span className="flex shrink-0 items-center gap-1.5">
            <span className={cn("size-1.5 rounded-full", enabled ? "bg-green-500" : "bg-muted-foreground/40")} />
            {count != null && count > 0 && (
              <span className="text-muted-foreground/50 text-xs tabular-nums">{count}</span>
            )}
          </span>
        ) : undefined
      }
    >
      {provider.name}
    </RailItem>
  );
}
