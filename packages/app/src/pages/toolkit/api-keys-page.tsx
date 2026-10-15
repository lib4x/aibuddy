import { useState } from "react";
import { AlertCircle, KeyRound, Plus, Search, SquarePen, Trash2 } from "lucide-react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";

import { providerMetaMap, SUPPORTED_PROVIDERS, type Model, type ProviderMeta } from "@aibuddy/common";

import { CapabilityIcon } from "@/components/capability-icon";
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
import { Input } from "@/components/ui/input";
import { SaveButton } from "@/components/ui/save-button";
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

const PROVIDER_DIALOG_SIZE = "h-[90dvh] max-h-[90dvh] overflow-hidden pb-3 sm:h-[80dvh] sm:max-w-4xl";

/** Provider overview and configuration dialogs, following the MCP settings layout. */
export function ApiKeysPage() {
  const { t } = useTranslation("toolkit");
  const { t: ts } = useTranslation("settings");

  const { data: apiKeys = [], isLoading, error, refetch } = useApiKeyList();
  const { data: userModels = [] } = useUserModelList();
  const [activeProvider, setActiveProvider] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [adding, setAdding] = useState(false);
  const [editingKey, setEditingKey] = useState(false);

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

  const visibleProviders = configured.filter((p) =>
    [p.name, p.id, keyMap.get(p.id)?.baseUrl ?? ""]
      .join(" ")
      .toLocaleLowerCase()
      .includes(search.trim().toLocaleLowerCase()),
  );
  const notifyError = (error: Error) => toast.error(error.message);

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

      <div className="flex-1 overflow-y-auto p-4 sm:p-8">
        <div className="mx-auto max-w-6xl space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="relative w-full min-w-0 sm:w-72">
              <Search className="text-muted-foreground pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2" />
              <Input
                className="pl-9"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder={t("apiKeys.search")}
                aria-label={t("apiKeys.search")}
              />
            </div>
            <Button
              variant="outline"
              disabled={isLoading || Boolean(error) || available.length === 0}
              onClick={() => setAdding(true)}
            >
              <Plus className="size-4" />
              {t("apiKeys.addProvider")}
            </Button>
          </div>
          {isLoading ? (
            <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
              {Array.from({ length: 6 }, (_, i) => (
                <Skeleton key={i} className="h-28 rounded-xl" />
              ))}
            </div>
          ) : error ? (
            <div className="flex flex-col items-center gap-3 py-16 text-center" role="alert">
              <AlertCircle className="text-destructive size-6" />
              <p className="text-destructive text-sm">{error.message}</p>
              <Button variant="outline" onClick={() => void refetch()}>
                {t("apiKeys.retry")}
              </Button>
            </div>
          ) : visibleProviders.length ? (
            <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
              {visibleProviders.map((p) => (
                <ProviderCard
                  key={p.id}
                  provider={p}
                  enabled={keyMap.get(p.id)?.enabled}
                  models={userModels.filter((m) => m.provider === p.id)}
                  endpoint={keyMap.get(p.id)?.baseUrl || p.defaultBaseUrl}
                  onClick={() => {
                    setEditingKey(false);
                    setActiveProvider(p.id);
                  }}
                />
              ))}
            </div>
          ) : (
            <div className="text-muted-foreground flex flex-col items-center gap-3 py-20 text-center">
              <KeyRound className="size-9" />
              <p className="text-sm">{t(search.trim() ? "apiKeys.noResults" : "apiKeys.empty")}</p>
              {!search.trim() && (
                <Button variant="outline" onClick={() => setAdding(true)}>
                  <Plus className="size-4" />
                  {t("apiKeys.addProvider")}
                </Button>
              )}
            </div>
          )}
        </div>
      </div>

      <Dialog open={adding && !provider} onOpenChange={setAdding}>
        <DialogContent className={`flex flex-col ${PROVIDER_DIALOG_SIZE}`}>
          <DialogHeader>
            <DialogTitle>{t("apiKeys.addProvider")}</DialogTitle>
            <DialogDescription>{t("apiKeys.description")}</DialogDescription>
          </DialogHeader>
          <div className="-m-2 grid min-h-0 content-start gap-3 overflow-y-auto p-2 sm:grid-cols-2">
            {available.map((p) => (
              <ProviderCard
                key={p.id}
                provider={p}
                onClick={() => {
                  setAdding(false);
                  setEditingKey(false);
                  setActiveProvider(p.id);
                }}
              />
            ))}
            {available.length === 0 && (
              <p className="text-muted-foreground text-sm">{t("apiKeys.noProvidersAvailable")}</p>
            )}
          </div>
        </DialogContent>
      </Dialog>

      <Dialog
        open={Boolean(provider) && !showAddModel && !editingModel && !confirmDelete}
        onOpenChange={(open) => {
          if (!open && !createApiKey.isPending) {
            setActiveProvider(null);
            setEditingKey(false);
          }
        }}
      >
        <DialogContent className={`flex flex-col ${PROVIDER_DIALOG_SIZE}`}>
          <DialogHeader>
            <DialogTitle>{t(apiKey && !editingKey ? "apiKeys.providerDetails" : "apiKeys.configureKey")}</DialogTitle>
            <DialogDescription>{provider?.name}</DialogDescription>
          </DialogHeader>
          {provider && (
            <div className="flex min-h-0 flex-1 flex-col">
              <header className="mb-4 flex shrink-0 flex-wrap items-center gap-3 border-b pb-4">
                <CapabilityIcon detail>
                  <ProviderIcon provider={provider.id} size="lg" bare className="size-6 [&_img]:size-6" />
                </CapabilityIcon>
                <div className="min-w-0 flex-1">
                  <div className="font-medium">{provider.name}</div>
                  <p className="text-muted-foreground text-sm">
                    {t(`providerDescriptions.${provider.id}`, { defaultValue: t("providerDescriptions._fallback") })}
                  </p>
                </div>
                {apiKey && !editingKey && (
                  <div className="flex items-center gap-2">
                    <Button
                      variant="ghost"
                      size="icon"
                      aria-label={t("apiKeys.editConnection")}
                      title={t("apiKeys.editConnection")}
                      onClick={() => setEditingKey(true)}
                    >
                      <SquarePen className="size-4" />
                    </Button>
                    <Switch
                      checked={apiKey.enabled}
                      disabled={updateApiKey.isPending}
                      aria-label={t("providerCard.enable")}
                      onCheckedChange={(enabled) =>
                        updateApiKey.mutate({ provider: provider.id, data: { enabled } }, { onError: notifyError })
                      }
                    />
                    <Button
                      variant="ghost"
                      size="icon"
                      className="text-muted-foreground hover:text-destructive"
                      aria-label={t("providerCard.deleteKey")}
                      onClick={() => setConfirmDelete(true)}
                    >
                      <Trash2 className="size-4" />
                    </Button>
                  </div>
                )}
              </header>
              {apiKey && !editingKey ? (
                <div className="min-h-0 flex-1 overflow-y-auto">
                  <ProviderDetail
                    apiKey={apiKey}
                    models={models}
                    onAddModel={() => setShowAddModel(true)}
                    onEditModel={setEditingModel}
                    onDeleteModel={(id) => deleteModel.mutate(id, { onError: notifyError })}
                  />
                </div>
              ) : (
                <AddApiKeyForm
                  key={provider.id}
                  provider={provider.id}
                  initialBaseUrl={apiKey?.baseUrl ?? undefined}
                  description={editingKey ? t("apiKeys.replaceKeyHint") : undefined}
                  onCancel={() => {
                    if (editingKey) setEditingKey(false);
                    else setActiveProvider(null);
                  }}
                  onSubmit={async (input) => {
                    await createApiKey.mutateAsync(input);
                    toast.success(t("apiKeys.saved"));
                    setEditingKey(false);
                    setActiveProvider(null);
                  }}
                  isSubmitting={createApiKey.isPending}
                />
              )}
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* Edit Model Dialog */}
      {editingModel && (
        <ModelFormDialog
          open
          onOpenChange={() => setEditingModel(null)}
          mode="byok"
          contentClassName={PROVIDER_DIALOG_SIZE}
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
          contentClassName={PROVIDER_DIALOG_SIZE}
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
      <Dialog
        open={confirmDelete}
        onOpenChange={(open) => {
          if (!deleteApiKey.isPending) setConfirmDelete(open);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("apiKeys.deleteTitle")}</DialogTitle>
            <DialogDescription>{t("apiKeys.deleteDescription", { provider: provider?.name ?? "" })}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" disabled={deleteApiKey.isPending} onClick={() => setConfirmDelete(false)}>
              {t("apiKeys.cancel")}
            </Button>
            <SaveButton
              variant="destructive"
              className="bg-destructive hover:bg-destructive/90 text-white"
              pending={deleteApiKey.isPending}
              label={t("apiKeys.delete")}
              savingLabel={t("apiKeys.deleting")}
              onClick={async () => {
                if (!provider) return;
                try {
                  await deleteApiKey.mutateAsync(provider.id);
                  setConfirmDelete(false);
                  setActiveProvider(null);
                } catch (error) {
                  if (error instanceof Error) notifyError(error);
                }
              }}
            />
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

// ---------------------------------------------------------------------------

function ProviderCard({
  provider,
  enabled,
  models,
  endpoint,
  onClick,
}: {
  provider: ProviderMeta;
  enabled?: boolean;
  models?: Model[];
  endpoint?: string;
  onClick: () => void;
}) {
  const { t } = useTranslation("toolkit");
  const modelNames = models?.map((model) => model.slug).join(" · ");
  return (
    <button
      type="button"
      onClick={onClick}
      className="card hover:bg-muted/50 focus-visible:ring-ring flex w-full items-start gap-3 rounded-xl p-4 text-left transition-colors focus-visible:ring-2 focus-visible:outline-none"
    >
      <CapabilityIcon>
        <ProviderIcon provider={provider.id} size="lg" bare className="size-5" />
      </CapabilityIcon>
      <span className="min-w-0 flex-1">
        <span className="flex items-center justify-between gap-2">
          <span className="truncate text-sm font-medium">{provider.name}</span>
          <span className="text-muted-foreground flex shrink-0 items-center gap-1.5 text-xs">
            {enabled === undefined ? (
              <Plus className="size-4" />
            ) : (
              <>
                <span
                  className={
                    enabled ? "size-1.5 rounded-full bg-green-500" : "bg-muted-foreground/50 size-1.5 rounded-full"
                  }
                />
                {t(enabled ? "providerCard.enabled" : "providerCard.disabled")}
              </>
            )}
          </span>
        </span>
        <span className="text-muted-foreground mt-1 block truncate text-xs" title={endpoint}>
          {endpoint || t(`providerDescriptions.${provider.id}`, { defaultValue: t("providerDescriptions._fallback") })}
        </span>
        {models !== undefined && (
          <span className="mt-3 flex min-w-0 items-center gap-2 border-t pt-2">
            <span className="text-muted-foreground shrink-0 text-xs tabular-nums">
              {t("apiKeys.modelCount", { count: models.length })}
            </span>
            <span className="text-muted-foreground/70 truncate text-xs" title={modelNames}>
              {modelNames || t("providerCard.addModelForProvider")}
            </span>
          </span>
        )}
      </span>
    </button>
  );
}
