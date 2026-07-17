import { useState, useTransition } from "react";
import { AlertCircle, Loader2, Plus, RefreshCw, Server, Settings, Trash2 } from "lucide-react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";

import type { McpServer } from "@zapvol/common";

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
import { ScrollArea } from "@/components/ui/scroll-area";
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
import { McpServerDetail } from "./components/mcp-server-detail";
import { McpServerRow } from "./components/mcp-server-row";
import { useToolkitStore } from "./store/toolkit-store";

// ============================================================================
// Custom server row
// ============================================================================

function CustomServerRow({
  server,
  onEdit,
  onDelete,
  onOpen,
  onToggleEnabled,
  deleting,
}: {
  server: McpServer;
  onEdit: () => void;
  onDelete: () => void;
  onOpen?: () => void;
  onToggleEnabled: (enabled: boolean) => void;
  deleting: boolean;
}) {
  const { t } = useTranslation("toolkit");
  const [confirmDelete, setConfirmDelete] = useState(false);

  const meta = (
    <div className="flex items-center gap-3.5">
      <div className="bg-muted flex size-10 items-center justify-center rounded-xl">
        <Server className="text-muted-foreground size-5" />
      </div>
      <div className="text-left">
        <p className="text-sm font-semibold">{server.displayName}</p>
        <p className="text-muted-foreground mt-0.5 text-xs">
          {server.transportType === "stdio"
            ? t("mcp.stdio")
            : server.transportType === "http"
              ? t("mcp.http")
              : t("mcp.sse")}
          {server.projectId && ` · ${t("mcp.projectScope")}`}
        </p>
      </div>
    </div>
  );

  return (
    <>
      <div className="flex items-center justify-between py-4">
        {onOpen ? (
          <button type="button" onClick={onOpen} className="min-w-0 rounded-md transition-opacity hover:opacity-80">
            {meta}
          </button>
        ) : (
          meta
        )}
        <div className="flex items-center gap-2">
          <Button
            variant="ghost"
            size="icon"
            className="text-muted-foreground size-8"
            onClick={onEdit}
            aria-label="Settings"
          >
            <Settings className="size-4" />
          </Button>
          <Switch checked={server.enabled} onCheckedChange={onToggleEnabled} />
          <Button
            variant="ghost"
            size="icon"
            className="text-muted-foreground hover:text-destructive size-8"
            onClick={() => setConfirmDelete(true)}
            aria-label="Delete"
          >
            <Trash2 className="size-4" />
          </Button>
        </div>
      </div>

      <Dialog open={confirmDelete} onOpenChange={setConfirmDelete}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("mcp.removeTitle")}</DialogTitle>
            <DialogDescription>{t("mcp.removeDescription", { name: server.displayName })}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirmDelete(false)}>
              {t("mcp.cancel")}
            </Button>
            <Button
              variant="destructive"
              onClick={() => {
                onDelete();
                setConfirmDelete(false);
              }}
              disabled={deleting}
            >
              {deleting && <Loader2 className="size-3.5 animate-spin" />}
              {t("mcp.remove")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

// ============================================================================
// McpPage
// ============================================================================

export function McpPage() {
  const { t: ts } = useTranslation("settings");
  const { activeServerId, setActiveServerId } = useToolkitStore();
  const { data } = useMcpServerList();

  const activeServer = activeServerId
    ? [...(data?.user ?? []), ...(data?.system ?? [])].find((s) => s.id === activeServerId)
    : null;

  return (
    <div className="flex flex-1 flex-col overflow-hidden">
      <NavPanelHeader
        left={
          <PageBreadcrumb
            items={[
              { label: ts("sidebar.title", "Settings"), href: "/settings" },
              // When drilled into a server, "MCP" becomes the way back to the list.
              activeServer
                ? { label: ts("sidebar.mcp"), onClick: () => setActiveServerId(null) }
                : { label: ts("sidebar.mcp") },
              ...(activeServer ? [{ label: activeServer.displayName || activeServer.name }] : []),
            ]}
          />
        }
      />
      <div className="min-h-0 flex-1">
        {activeServerId ? <McpServerDetail serverId={activeServerId} /> : <McpPanel onOpenServer={setActiveServerId} />}
      </div>
    </div>
  );
}

export function McpPanel({
  mode = "user",
  onOpenServer,
}: {
  mode?: "admin" | "user";
  onOpenServer?: (id: string) => void;
}) {
  const { t } = useTranslation("toolkit");
  const { data, isLoading, error, refetch } = useMcpServerList();
  const createServer = useAddMcpServer();
  const updateServer = useUpdateMcpServer();
  const setServerEnabled = useSetMcpServerEnabled();
  const deleteServer = useRemoveMcpServer();
  const installServer = useInstallMcpServer();
  const deleteCredential = useDeleteMcpCredential();

  const [formState, setFormState] = useState<null | "add" | McpServer>(null);
  const [, startTransition] = useTransition();

  const [installingId, setInstallingId] = useState<string | null>(null);
  const [uninstallingId, setUninstallingId] = useState<string | null>(null);

  const showAddForm = () => startTransition(() => setFormState("add"));
  const showEditForm = (server: McpServer) => startTransition(() => setFormState(server));

  const notifyError = (error: Error) => toast.error(error.message || t("mcp.toast.failed"));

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
    setUninstallingId(server.id);
    deleteCredential.mutate(server.id, {
      onSuccess: () => toast.success(t("mcp.toast.uninstalled", { name: server.displayName })),
      onError: notifyError,
      onSettled: () => setUninstallingId(null),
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

  // Form view
  if (formState !== null) {
    const editingServer = formState === "add" ? undefined : formState;
    return (
      <ScrollArea className="h-full w-full">
        <div className="p-6">
          <div className="mx-auto max-w-3xl">
            <McpAddServerForm
              editingServer={editingServer}
              readOnly={editingServer?.scope === "system"}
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
                    toast.success(t("mcp.toast.updated", { name: editingServer?.displayName ?? d.displayName }));
                    setFormState(null);
                  },
                  onError: notifyError,
                })
              }
              saving={createServer.isPending || updateServer.isPending}
            />
          </div>
        </div>
      </ScrollArea>
    );
  }

  // Main list
  const userServers = data?.user ?? [];
  const systemServers = data?.system ?? [];
  const isAdmin = mode === "admin";

  return (
    <ScrollArea className="h-full w-full">
      <div className="p-6">
        <div className="mx-auto max-w-3xl">
          <div className="flex items-center justify-between">
            <p className="text-muted-foreground text-sm">
              {t("mcp.description")}{" "}
              <a
                href="https://modelcontextprotocol.io/docs/getting-started/intro"
                target="_blank"
                rel="noopener noreferrer"
                className="text-primary hover:underline"
              >
                {t("mcp.learnMore")}
              </a>
            </p>
            <Button variant="ghost" size="sm" className="text-muted-foreground shrink-0" onClick={() => refetch()}>
              <RefreshCw className="size-4" />
              {t("mcp.restart")}
            </Button>
          </div>

          <div className="mt-6">
            {isLoading ? (
              <div className="flex h-40 items-center justify-center">
                <Loader2 className="text-muted-foreground size-6 animate-spin" />
              </div>
            ) : error ? (
              <div className="flex h-40 flex-col items-center justify-center gap-2">
                <AlertCircle className="text-destructive size-8" />
                <p className="text-destructive text-sm">{error.message}</p>
              </div>
            ) : (
              <div className="space-y-10">
                <section>
                  <h3 className="text-base font-semibold">{t("mcp.customServers")}</h3>
                  <div className="border-border mt-3 rounded-xl border">
                    {userServers.length === 0 ? (
                      <div className="flex items-center justify-between px-5 py-4">
                        <span className="text-muted-foreground text-sm">{t("mcp.noCustomServers")}</span>
                        <Button variant="ghost" size="sm" className="text-muted-foreground" onClick={showAddForm}>
                          <Plus className="size-4" />
                          {t("mcp.addServer")}
                        </Button>
                      </div>
                    ) : (
                      <div className="divide-border divide-y px-5">
                        {userServers.map((s) => (
                          <CustomServerRow
                            key={s.id}
                            server={s}
                            onEdit={() => showEditForm(s)}
                            onDelete={() =>
                              deleteServer.mutate(s.id, {
                                onSuccess: () => toast.success(t("mcp.toast.removed", { name: s.displayName })),
                                onError: notifyError,
                              })
                            }
                            onOpen={onOpenServer ? () => onOpenServer(s.id) : undefined}
                            onToggleEnabled={(enabled) => handleToggleEnabled(s, enabled)}
                            deleting={deleteServer.isPending}
                          />
                        ))}
                        <div className="flex justify-end py-3">
                          <Button variant="ghost" size="sm" className="text-muted-foreground" onClick={showAddForm}>
                            <Plus className="size-4" />
                            {t("mcp.addServer")}
                          </Button>
                        </div>
                      </div>
                    )}
                  </div>
                </section>

                {systemServers.length > 0 && (
                  <section>
                    <div className="flex items-center justify-between">
                      <h3 className="text-base font-semibold">{t("mcp.systemServers")}</h3>
                      <Button variant="ghost" size="sm" className="text-muted-foreground" onClick={() => refetch()}>
                        <RefreshCw className="size-4" />
                        {t("mcp.refresh")}
                      </Button>
                    </div>

                    <div className="border-border mt-3 rounded-xl border">
                      <div className="divide-border divide-y px-5">
                        {systemServers.map((s) => (
                          <McpServerRow
                            key={s.id}
                            server={s}
                            onInstall={(credentials) => handleInstall(s, credentials)}
                            onUninstall={() => handleUninstall(s)}
                            onToggle={(enabled) => handleToggleEnabled(s, enabled)}
                            onEdit={s.installed ? () => showEditForm(s) : undefined}
                            onOpen={onOpenServer && s.installed ? () => onOpenServer(s.id) : undefined}
                            installing={installingId === s.id}
                            uninstalling={uninstallingId === s.id}
                          />
                        ))}
                      </div>
                    </div>
                  </section>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    </ScrollArea>
  );
}
