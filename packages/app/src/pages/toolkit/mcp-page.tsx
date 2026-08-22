import { useState, useTransition } from "react";
import { Icon as IconifyIcon } from "@iconify/react";
import { AlertCircle, Loader2, Plus, Puzzle, Server, Settings, Trash2 } from "lucide-react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";

import type { McpServer, McpTransportConfig } from "@aibuddy/common";

import { cn } from "@/lib/utils";
import { NavPanelHeader } from "@/components/layout/nav-panel-header";
import { RailGroup, RailItem } from "@/components/layout/nav-rail";
import { PageBreadcrumb } from "@/components/layout/page-breadcrumb";
import { PanelCard } from "@/components/layout/panel-card";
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
import { McpServerDetail } from "./components/mcp-server-detail";
import { useToolkitStore } from "./store/toolkit-store";

/**
 * MCP settings — split layout (server list left, detail right), mirroring
 * `/settings/skills`. Selection lives in {@link useToolkitStore} (`activeServerId`).
 * Installed / custom servers open a detail pane whose header carries every
 * management control (enable / edit / authorize / delete / uninstall); the
 * add-edit form takes over the right pane. Uninstalled system servers are not
 * selectable — they install inline from the list (install needs the credential
 * flow and an uninstalled server has no tools to show).
 */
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

  const [formState, setFormState] = useState<null | "add" | McpServer>(null);
  const [, startTransition] = useTransition();
  const [installingId, setInstallingId] = useState<string | null>(null);

  const notifyError = (e: Error) => toast.error(e.message || t("mcp.toast.failed"));

  const showAddForm = () => {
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
        right={
          <Button size="sm" variant="outline" onClick={showAddForm}>
            <Plus className="size-3.5" />
            {t("mcp.addServer")}
          </Button>
        }
      />
      <PanelCard>
        <div className="flex w-60 shrink-0 flex-col border-r">
          <McpServerList
            data={data}
            isLoading={isLoading}
            error={error}
            activeServerId={activeServerId}
            installingId={installingId}
            onSelect={(id) => {
              setFormState(null);
              setActiveServerId(id);
            }}
            onInstall={handleInstall}
          />
        </div>
        <div className="min-w-0 flex-1">
          {formState !== null ? (
            <FormPane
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
      </PanelCard>
    </div>
  );
}

// ============================================================================
// List column
// ============================================================================

function StatusDot({ on }: { on: boolean }) {
  return <span className={cn("size-1.5 shrink-0 rounded-full", on ? "bg-green-500" : "bg-muted-foreground/40")} />;
}

function ServerIcon({ server }: { server: McpServer }) {
  if (server.scope === "system") {
    return server.icon ? (
      <IconifyIcon icon={server.icon} className="size-4 shrink-0" />
    ) : (
      <Puzzle className="text-muted-foreground size-4 shrink-0" />
    );
  }
  return <Server className="text-muted-foreground size-4 shrink-0" />;
}

function ServerSelectRow({
  server,
  isActive,
  onSelect,
}: {
  server: McpServer;
  isActive: boolean;
  onSelect: () => void;
}) {
  return (
    <RailItem
      active={isActive}
      onClick={onSelect}
      leading={<ServerIcon server={server} />}
      trailing={<StatusDot on={server.enabled} />}
    >
      {server.displayName || server.name}
    </RailItem>
  );
}

/** Uninstalled system server — install inline (needs credential flow, no tools yet). */
function ServerInstallRow({
  server,
  installing,
  onInstall,
}: {
  server: McpServer;
  installing: boolean;
  onInstall: (credentials: Record<string, string>) => void;
}) {
  const { t } = useTranslation("toolkit");
  const [credentialOpen, setCredentialOpen] = useState(false);
  const needsCredentialInput = !["none", "oauth"].includes(server.authType);

  const handleInstallClick = () => {
    if (needsCredentialInput && server.authSchema?.length) setCredentialOpen(true);
    else onInstall({});
  };

  return (
    <div className="flex items-center gap-2 rounded-lg px-2.5 py-1.5">
      <ServerIcon server={server} />
      <span className="text-muted-foreground min-w-0 flex-1 truncate text-sm">{server.displayName || server.name}</span>
      <Button
        variant="outline"
        size="sm"
        className="h-6 px-2 text-xs"
        onClick={handleInstallClick}
        disabled={installing}
      >
        {installing ? <Loader2 className="size-3 animate-spin" /> : t("mcpServer.install")}
      </Button>
      {needsCredentialInput && (
        <McpCredentialDialog
          server={server}
          open={credentialOpen}
          onOpenChange={setCredentialOpen}
          onSave={(credentials) => {
            onInstall(credentials);
            setCredentialOpen(false);
          }}
          saving={installing}
        />
      )}
    </div>
  );
}

function McpServerList({
  data,
  isLoading,
  error,
  activeServerId,
  installingId,
  onSelect,
  onInstall,
}: {
  data: ReturnType<typeof useMcpServerList>["data"];
  isLoading: boolean;
  error: Error | null;
  activeServerId: string | null;
  installingId: string | null;
  onSelect: (id: string) => void;
  onInstall: (server: McpServer, credentials: Record<string, string>) => void;
}) {
  const { t } = useTranslation("toolkit");

  if (isLoading) {
    return (
      <div className="space-y-1.5 p-3">
        {Array.from({ length: 6 }).map((_, i) => (
          <Skeleton key={i} className="h-7 w-full" />
        ))}
      </div>
    );
  }

  if (error) {
    return (
      <div className="flex h-40 flex-col items-center justify-center gap-2 px-3 text-center">
        <AlertCircle className="text-destructive size-6" />
        <p className="text-destructive text-xs">{error.message}</p>
      </div>
    );
  }

  const userServers = data?.user ?? [];
  const systemServers = data?.system ?? [];
  const systemInstalled = systemServers.filter((s) => s.installed);
  const systemAvailable = systemServers.filter((s) => !s.installed);

  return (
    <ScrollArea className="min-h-0 flex-1">
      <div className="flex flex-col gap-4 px-3 py-6">
        <RailGroup label={t("mcp.customServers")}>
          {userServers.length === 0 ? (
            <p className="text-muted-foreground px-2.5 py-1 text-xs">{t("mcp.noCustomServers")}</p>
          ) : (
            userServers.map((s) => (
              <ServerSelectRow
                key={s.id}
                server={s}
                isActive={activeServerId === s.id}
                onSelect={() => onSelect(s.id)}
              />
            ))
          )}
        </RailGroup>

        {systemServers.length > 0 && (
          <RailGroup label={t("mcp.systemServers")}>
            {systemInstalled.map((s) => (
              <ServerSelectRow
                key={s.id}
                server={s}
                isActive={activeServerId === s.id}
                onSelect={() => onSelect(s.id)}
              />
            ))}
            {systemAvailable.map((s) => (
              <ServerInstallRow
                key={s.id}
                server={s}
                installing={installingId === s.id}
                onInstall={(credentials) => onInstall(s, credentials)}
              />
            ))}
          </RailGroup>
        )}
      </div>
    </ScrollArea>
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
  editingServer,
  onBack,
  onSave,
  onUpdate,
  saving,
}: {
  editingServer?: McpServer;
  onBack: () => void;
  onSave: (data: { name: string; displayName: string; transport: McpTransportConfig }) => void;
  onUpdate: (data: { id: string; displayName: string; transport: McpTransportConfig }) => void;
  saving: boolean;
}) {
  return (
    <ScrollArea className="h-full w-full">
      <div className="px-8 py-10">
        <div className="mx-auto w-full max-w-3xl">
          <McpAddServerForm
            editingServer={editingServer}
            readOnly={editingServer?.scope === "system"}
            onBack={onBack}
            onSave={onSave}
            onUpdate={onUpdate}
            saving={saving}
          />
        </div>
      </div>
    </ScrollArea>
  );
}
