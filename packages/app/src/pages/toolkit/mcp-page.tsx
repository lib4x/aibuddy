import { useState, useTransition } from "react";
import { AlertCircle, Check, ChevronDown, Loader2, Plus, Puzzle, Search, Server, Settings, Trash2 } from "lucide-react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";

import type { McpServer, McpTransportConfig } from "@aibuddy/common";

import { cn } from "@/lib/utils";
import { CapabilityIcon } from "@/components/capability-icon";
import { NavPanelHeader } from "@/components/layout/nav-panel-header";
import { PageBreadcrumb } from "@/components/layout/page-breadcrumb";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import {
  useAddMcpServer,
  useDeleteMcpCredential,
  useInstallMcpServer,
  useMcpServerList,
  useRemoveMcpServer,
  useSetMcpServerEnabled,
  useUpdateMcpServer,
} from "@/hooks/queries/use-mcp";

import { McpAddServerForm } from "./components/mcp-add-server-form";
import { McpCredentialDialog } from "./components/mcp-credential-dialog";
import { McpIcon } from "./components/mcp-icon";
import { McpServerDetail } from "./components/mcp-server-detail";
import { useToolkitStore } from "./store/toolkit-store";

export function McpPage() {
  const { t } = useTranslation("toolkit");
  const { t: ts } = useTranslation("settings");
  const activeServerId = useToolkitStore((s) => s.activeServerId);
  const setActiveServerId = useToolkitStore((s) => s.setActiveServerId);

  const { data, isLoading, error } = useMcpServerList();
  const createServer = useAddMcpServer();
  const updateServer = useUpdateMcpServer();
  const setServerEnabled = useSetMcpServerEnabled();
  const deleteServer = useRemoveMcpServer();
  const installServer = useInstallMcpServer();
  const deleteCredential = useDeleteMcpCredential();

  const [browsing, setBrowsing] = useState(false);
  const [search, setSearch] = useState("");
  const [gallerySearch, setGallerySearch] = useState("");
  const [filter, setFilter] = useState("all");
  const [initialMode, setInitialMode] = useState<"form" | "json">("form");
  const [formState, setFormState] = useState<null | "add" | McpServer>(null);
  const [, startTransition] = useTransition();
  const [installingId, setInstallingId] = useState<string | null>(null);

  const notifyError = (e: Error) => toast.error(e.message || t("mcp.toast.failed"));

  const showAddForm = (mode: "form" | "json") => {
    setInitialMode(mode);
    setActiveServerId(null);
    startTransition(() => setFormState("add"));
  };
  const showEditForm = (server: McpServer) => startTransition(() => setFormState(server));

  const handleInstall = (server: McpServer, credentials: Record<string, string>) => {
    setInstallingId(server.id);
    installServer.mutate(
      { mcpServerId: server.id, credentials },
      {
        onSuccess: () => toast.success(t("mcp.toast.installed", { name: server.displayName })),
        onError: notifyError,
        onSettled: () => setInstallingId(null),
      },
    );
  };

  const handleUninstall = (server: McpServer) => {
    deleteCredential.mutate(server.id, {
      onSuccess: () => {
        toast.success(t("mcp.toast.uninstalled", { name: server.displayName }));
        if (activeServerId === server.id) setActiveServerId(null);
      },
      onError: notifyError,
    });
  };

  const handleToggleEnabled = (server: McpServer, enabled: boolean) => {
    setServerEnabled.mutate(
      { id: server.id, enabled },
      {
        onSuccess: () =>
          toast.success(t(enabled ? "mcp.toast.enabled" : "mcp.toast.disabled", { name: server.displayName })),
        onError: notifyError,
      },
    );
  };

  const handleDelete = (server: McpServer) =>
    deleteServer.mutate(server.id, {
      onSuccess: () => {
        toast.success(t("mcp.toast.removed", { name: server.displayName }));
        if (activeServerId === server.id) setActiveServerId(null);
      },
      onError: notifyError,
    });

  const allServers = [...(data?.user ?? []), ...(data?.system ?? [])];
  const activeServer = activeServerId ? (allServers.find((s) => s.id === activeServerId) ?? null) : null;

  return (
    <div className="flex flex-1 flex-col overflow-hidden">
      <NavPanelHeader
        left={
          <PageBreadcrumb
            items={[{ label: ts("sidebar.title", "Settings"), href: "/settings" }, { label: ts("sidebar.mcp") }]}
          />
        }
      />
      <div className="flex-1 overflow-y-auto p-4 sm:p-8">
        <div className="mx-auto max-w-6xl space-y-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <ConnectorSearch value={search} onChange={setSearch} />
            <div className="flex gap-2">
              <Button variant="outline" onClick={() => setBrowsing(true)}>
                {t("connectors.browse")}
              </Button>
              <CreateConnectorMenu onCreate={showAddForm} />
            </div>
          </div>
          <McpServerList
            data={data}
            isLoading={isLoading}
            error={error}
            search={search}
            gallery={false}
            filter="added"
            installingId={installingId}
            onSelect={setActiveServerId}
            onInstall={handleInstall}
          />
        </div>
      </div>
      <Dialog open={browsing && !activeServer && formState === null} onOpenChange={setBrowsing}>
        <DialogContent className="flex h-[85dvh] flex-col gap-5 p-5 sm:max-w-5xl sm:p-8" aria-describedby={undefined}>
          <DialogHeader>
            <DialogTitle className="text-xl">{t("connectors.title")}</DialogTitle>
          </DialogHeader>
          <div className="flex gap-3">
            <ConnectorSearch value={gallerySearch} onChange={setGallerySearch} expanded />
            <CreateConnectorMenu onCreate={showAddForm} />
          </div>
          <div className="flex gap-1 overflow-x-auto">
            {["all", "available", "added", "custom"].map((value) => (
              <Button
                key={value}
                variant={filter === value ? "secondary" : "ghost"}
                aria-pressed={filter === value}
                onClick={() => setFilter(value)}
              >
                {t(`connectors.${value}`)}
              </Button>
            ))}
          </div>
          {/* Keep card shadows and focus rings inside the scroll viewport's clipping bounds. */}
          <div className="-m-2 min-h-0 flex-1 overflow-y-auto p-2">
            <McpServerList
              data={data}
              isLoading={isLoading}
              error={error}
              search={gallerySearch}
              gallery
              filter={filter}
              installingId={installingId}
              onSelect={setActiveServerId}
              onInstall={handleInstall}
            />
          </div>
        </DialogContent>
      </Dialog>
      <Dialog
        open={formState !== null || Boolean(activeServer)}
        onOpenChange={(open) => {
          if (!open && !createServer.isPending && !updateServer.isPending) {
            setFormState(null);
            setActiveServerId(null);
          }
        }}
      >
        <DialogContent
          className={cn(
            "flex max-h-[90dvh] flex-col overflow-hidden",
            formState !== null ? "sm:max-w-2xl" : "h-[80dvh] sm:max-w-4xl",
          )}
          aria-describedby={undefined}
        >
          <DialogHeader>
            <DialogTitle>{t(formState !== null ? "connectors.configuration" : "connectors.details")}</DialogTitle>
          </DialogHeader>
          <div className="min-h-0 flex-1 overflow-y-auto">
            {formState !== null ? (
              <FormPane
                initialMode={initialMode}
                editingServer={formState === "add" ? undefined : formState}
                onBack={() => setFormState(null)}
                onSave={(d) =>
                  createServer.mutate(d, {
                    onSuccess: () => {
                      toast.success(t("mcp.toast.added", { name: d.displayName }));
                      setFormState(null);
                    },
                    onError: notifyError,
                  })
                }
                onUpdate={(d) =>
                  updateServer.mutate(d, {
                    onSuccess: () => {
                      toast.success(t("mcp.toast.updated", { name: d.displayName }));
                      setFormState(null);
                    },
                    onError: notifyError,
                  })
                }
                saving={createServer.isPending || updateServer.isPending}
              />
            ) : activeServer ? (
              <McpServerDetail
                serverId={activeServer.id}
                actions={
                  <ServerActions
                    server={activeServer}
                    onEdit={() => showEditForm(activeServer)}
                    onToggleEnabled={(enabled) => handleToggleEnabled(activeServer, enabled)}
                    onDelete={() => handleDelete(activeServer)}
                    onReauthorize={(credentials) => handleInstall(activeServer, credentials)}
                    onUninstall={() => handleUninstall(activeServer)}
                    toggling={setServerEnabled.isPending}
                    deleting={deleteServer.isPending}
                    uninstalling={deleteCredential.isPending}
                    installing={installingId === activeServer.id}
                  />
                }
              />
            ) : (
              <div className="flex h-full items-center justify-center">
                <p className="text-muted-foreground text-sm">{t("mcp.selectServer")}</p>
              </div>
            )}
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}

// ============================================================================
// List column
// ============================================================================

function ConnectorSearch({
  value,
  onChange,
  expanded = false,
}: {
  value: string;
  onChange: (value: string) => void;
  expanded?: boolean;
}) {
  const { t } = useTranslation("toolkit");
  return (
    <div className={cn("relative min-w-0", expanded ? "flex-1" : "w-full sm:w-72")}>
      <Search className="text-muted-foreground pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2" />
      <Input
        className="pl-9"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder={t("connectors.search")}
        aria-label={t("connectors.search")}
      />
    </div>
  );
}

function ConnectorCard({
  server,
  gallery,
  installing,
  onSelect,
  onInstall,
}: {
  server: McpServer;
  gallery: boolean;
  installing: boolean;
  onSelect: () => void;
  onInstall: (credentials: Record<string, string>) => void;
}) {
  const { t } = useTranslation("toolkit");
  const [credentialOpen, setCredentialOpen] = useState(false);
  const added = server.scope === "user" || server.installed;
  const needsCredentialInput = !["none", "oauth"].includes(server.authType);
  const status = !server.enabled
    ? "disabled"
    : server.authType !== "none" && !server.authorized
      ? "needsAuth"
      : "enabled";
  return (
    <>
      <button
        type="button"
        disabled={installing}
        onClick={() => {
          if (added) onSelect();
          else if (needsCredentialInput && server.authSchema?.length) setCredentialOpen(true);
          else onInstall({});
        }}
        className="card hover:bg-muted/50 focus-visible:ring-ring flex min-h-28 w-full items-center gap-4 rounded-xl p-5 text-left transition-colors focus-visible:ring-2 focus-visible:outline-none disabled:opacity-60"
      >
        <CapabilityIcon>
          {server.icon ? (
            <McpIcon icon={server.icon} className="size-5 object-contain" />
          ) : server.scope === "user" ? (
            <Server className="size-5" />
          ) : (
            <Puzzle className="size-5" />
          )}
        </CapabilityIcon>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-base font-medium">{server.displayName || server.name}</span>
          <span className="text-muted-foreground mt-1 line-clamp-2 text-sm">
            {server.description ||
              t(server.scope === "user" ? "connectors.customDescription" : "connectors.systemDescription")}
          </span>
        </span>
        <span className="text-muted-foreground flex shrink-0 items-center gap-1.5 text-xs">
          {installing ? (
            <Loader2 className="size-5 animate-spin" />
          ) : !added ? (
            <span
              className="flex size-9 items-center justify-center rounded-md border"
              aria-label={t("connectors.add")}
            >
              <Plus className="size-4" />
            </span>
          ) : (
            <>
              {(gallery || status === "enabled") && <Check className="size-4" />}
              <span>{t(`connectors.${gallery ? "added" : status}`)}</span>
            </>
          )}
        </span>
      </button>
      {needsCredentialInput && (
        <McpCredentialDialog
          server={server}
          open={credentialOpen}
          onOpenChange={setCredentialOpen}
          saving={installing}
          onSave={(credentials) => {
            onInstall(credentials);
            setCredentialOpen(false);
          }}
        />
      )}
    </>
  );
}

function McpServerList({
  data,
  isLoading,
  error,
  search,
  gallery,
  filter,
  installingId,
  onSelect,
  onInstall,
}: {
  data: ReturnType<typeof useMcpServerList>["data"];
  isLoading: boolean;
  error: Error | null;
  search: string;
  gallery: boolean;
  filter: string;
  installingId: string | null;
  onSelect: (id: string) => void;
  onInstall: (server: McpServer, credentials: Record<string, string>) => void;
}) {
  const { t } = useTranslation("toolkit");
  if (isLoading)
    return (
      <div className="grid gap-4 md:grid-cols-2">
        {Array.from({ length: 4 }, (_, i) => (
          <Skeleton key={i} className="h-28 rounded-xl" />
        ))}
      </div>
    );
  if (error)
    return (
      <div className="flex flex-col items-center gap-3 py-16 text-center">
        <AlertCircle className="text-destructive size-6" />
        <p className="text-destructive text-sm">{error.message}</p>
      </div>
    );
  const servers = [...(data?.user ?? []), ...(data?.system ?? [])].filter((server) => {
    const added = server.scope === "user" || server.installed;
    return (
      (!gallery || server.published !== false) &&
      `${server.displayName} ${server.name} ${server.description ?? ""}`
        .toLocaleLowerCase()
        .includes(search.trim().toLocaleLowerCase()) &&
      (filter === "all" || (filter === "added" ? added : filter === "available" ? !added : server.scope === "user"))
    );
  });
  if (!servers.length)
    return (
      <div className="text-muted-foreground flex flex-col items-center gap-3 py-20 text-center">
        <Puzzle className="size-9" />
        <p className="text-sm">{t(search || gallery ? "connectors.noResults" : "connectors.empty")}</p>
      </div>
    );
  return (
    <div className="grid gap-4 md:grid-cols-2">
      {servers.map((server) => (
        <ConnectorCard
          key={server.id}
          server={server}
          gallery={gallery}
          installing={installingId === server.id}
          onSelect={() => onSelect(server.id)}
          onInstall={(credentials) => onInstall(server, credentials)}
        />
      ))}
    </div>
  );
}

// ============================================================================
// Detail-header action cluster (custom + installed system servers)
// ============================================================================

function ServerActions({
  server,
  onEdit,
  onToggleEnabled,
  onDelete,
  onReauthorize,
  onUninstall,
  toggling,
  deleting,
  uninstalling,
  installing,
}: {
  server: McpServer;
  onEdit: () => void;
  onToggleEnabled: (enabled: boolean) => void;
  onDelete: () => void;
  onReauthorize: (credentials: Record<string, string>) => void;
  onUninstall: () => void;
  toggling: boolean;
  deleting: boolean;
  uninstalling: boolean;
  installing: boolean;
}) {
  const { t } = useTranslation("toolkit");
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [credentialOpen, setCredentialOpen] = useState(false);

  const isSystem = server.scope === "system";
  const needsAuth = server.authType !== "none";
  const needsCredentialInput = !["none", "oauth"].includes(server.authType);
  const busy = deleting || uninstalling;

  const handleAuthorize = () => {
    if (server.authType === "oauth") {
      window.location.href = `/api/mcp-oauth/authorize?provider=${server.name}&mcpServerId=${server.id}`;
      return;
    }
    setCredentialOpen(true);
  };

  return (
    <>
      {isSystem && needsAuth && !server.authorized && (
        <Button variant="outline" size="sm" onClick={handleAuthorize}>
          {t("mcpServer.authorize")}
        </Button>
      )}
      {isSystem && needsAuth && server.authorized && (
        <Button variant="ghost" size="sm" className="text-muted-foreground" onClick={handleAuthorize}>
          {t("mcpServer.reauthorize")}
        </Button>
      )}

      <Button
        variant="ghost"
        size="icon"
        className="text-muted-foreground size-8"
        onClick={onEdit}
        aria-label={t("mcp.addServer")}
      >
        <Settings className="size-4" />
      </Button>

      <Switch checked={server.enabled} disabled={toggling} onCheckedChange={onToggleEnabled} />

      <Button
        variant="ghost"
        size="icon"
        className="text-muted-foreground hover:text-destructive size-8"
        onClick={() => setConfirmRemove(true)}
        disabled={busy}
        aria-label={isSystem ? t("mcpServer.uninstall") : t("mcp.remove")}
      >
        {busy ? <Loader2 className="size-4 animate-spin" /> : <Trash2 className="size-4" />}
      </Button>

      <Dialog open={confirmRemove} onOpenChange={setConfirmRemove}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{isSystem ? t("mcpServer.uninstallTitle") : t("mcp.removeTitle")}</DialogTitle>
            <DialogDescription>
              {isSystem
                ? t("mcpServer.uninstallDescription", { name: server.displayName })
                : t("mcp.removeDescription", { name: server.displayName })}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirmRemove(false)}>
              {t("mcp.cancel")}
            </Button>
            <Button
              variant="destructive"
              disabled={busy}
              onClick={() => {
                if (isSystem) onUninstall();
                else onDelete();
                setConfirmRemove(false);
              }}
            >
              {busy && <Loader2 className="size-3.5 animate-spin" />}
              {isSystem ? t("mcpServer.uninstall") : t("mcp.remove")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {needsCredentialInput && (
        <McpCredentialDialog
          server={server}
          open={credentialOpen}
          onOpenChange={setCredentialOpen}
          onSave={(credentials) => {
            onReauthorize(credentials);
            setCredentialOpen(false);
          }}
          saving={installing}
        />
      )}
    </>
  );
}

// ============================================================================
// Add / edit form pane
// ============================================================================

function FormPane({
  initialMode,
  editingServer,
  onBack,
  onSave,
  onUpdate,
  saving,
}: {
  initialMode: "form" | "json";
  editingServer?: McpServer;
  onBack: () => void;
  onSave: (data: {
    name: string;
    displayName: string;
    description?: string;
    icon?: string;
    transport: McpTransportConfig;
  }) => void;
  onUpdate: (data: {
    id: string;
    displayName: string;
    description?: string;
    icon?: string;
    transport: McpTransportConfig;
  }) => void;
  saving: boolean;
}) {
  return (
    <div className="w-full">
      <div className="px-1 py-2">
        <div className="mx-auto w-full max-w-3xl">
          <McpAddServerForm
            key={editingServer?.id ?? initialMode}
            initialMode={initialMode}
            embedded
            editingServer={editingServer}
            readOnly={editingServer?.scope === "system"}
            onBack={onBack}
            onSave={onSave}
            onUpdate={onUpdate}
            saving={saving}
          />
        </div>
      </div>
    </div>
  );
}

function CreateConnectorMenu({ onCreate }: { onCreate: (mode: "form" | "json") => void }) {
  const { t } = useTranslation("toolkit");
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="outline">
          {t("connectors.create")}
          <ChevronDown className="size-4" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem onSelect={() => onCreate("form")}>{t("mcpForm.connectCustom")}</DropdownMenuItem>
        <DropdownMenuItem onSelect={() => onCreate("json")}>{t("connectors.importJson")}</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
