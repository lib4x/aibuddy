import { useState, useTransition } from "react";
import { Icon } from "@iconify/react";
import { AlertCircle, Network, Plus } from "lucide-react";
import { useTranslation } from "react-i18next";

import type { McpServer } from "@aibuddy/common";
import { NavPanelHeader } from "@aibuddy/app/components/layout/nav-panel-header";
import { PageBreadcrumb } from "@aibuddy/app/components/layout/page-breadcrumb";
import { Button } from "@aibuddy/app/components/ui/button";
import { ScrollArea } from "@aibuddy/app/components/ui/scroll-area";
import { Skeleton } from "@aibuddy/app/components/ui/skeleton";
import { Switch } from "@aibuddy/app/components/ui/switch";
import { cn } from "@aibuddy/app/lib/utils";
import { McpAddServerForm } from "@aibuddy/app/pages/toolkit/components/mcp-add-server-form";
import {
  useAdminCreateSystemMcpServer,
  useAdminSystemMcpServers,
  useAdminUpdateSystemMcpServer,
} from "@aibuddy/web-admin/hooks/use-admin";

export function McpAdminPage() {
  const { t } = useTranslation("admin");
  const { data: servers, isLoading, error } = useAdminSystemMcpServers();
  const createServer = useAdminCreateSystemMcpServer();
  const updateServer = useAdminUpdateSystemMcpServer();

  const [formState, setFormState] = useState<null | "add" | McpServer>(null);
  const [, startTransition] = useTransition();

  const showAddForm = () => startTransition(() => setFormState("add"));
  const showEditForm = (server: McpServer) => startTransition(() => setFormState(server));

  const serverList = (servers ?? []) as McpServer[];
  const activeId = formState !== null && formState !== "add" ? formState.id : null;
  const liveActiveServer = activeId ? (serverList.find((s) => s.id === activeId) ?? null) : null;

  return (
    <div className="flex flex-1 flex-col overflow-hidden">
      <NavPanelHeader
        left={
          <PageBreadcrumb
            items={[{ label: t("sidebar.title", "Admin"), href: "/admin/users" }, { label: t("sidebar.mcp", "MCP") }]}
          />
        }
        right={
          <Button variant="outline" size="sm" className="h-8" onClick={showAddForm}>
            <Plus className="size-4" />
            {t("mcp.addServer")}
          </Button>
        }
      />
      <div className="min-h-0 flex-1 px-4 pt-0 pb-2">
        <div className="bg-card flex h-full overflow-hidden rounded-xl border shadow-sm">
          {/* List */}
          <div className="flex w-60 shrink-0 flex-col border-r">
            <McpServerListPanel
              servers={serverList}
              isLoading={isLoading}
              error={error}
              activeId={activeId}
              onSelect={showEditForm}
              onShowAddForm={showAddForm}
            />
          </div>

          {/* Detail / Form */}
          <div className="min-w-0 flex-1">
            {formState !== null ? (
              <div className="flex h-full flex-col">
                {liveActiveServer && (
                  <div className="flex h-11 shrink-0 items-center gap-3 border-b px-4">
                    <span className="min-w-0 flex-1 truncate text-sm font-semibold">
                      {liveActiveServer.displayName}
                    </span>
                    <Switch
                      checked={liveActiveServer.enabled}
                      onCheckedChange={(enabled) => updateServer.mutate({ id: liveActiveServer.id, data: { enabled } })}
                    />
                  </div>
                )}
                <ScrollArea className="flex-1">
                  <div className="px-6 py-5">
                    <McpAddServerForm
                      editingServer={formState === "add" ? undefined : formState}
                      onSave={(d) =>
                        createServer.mutate(d as Record<string, unknown>, {
                          onSuccess: () => setFormState(null),
                        })
                      }
                      onUpdate={(d) =>
                        updateServer.mutate(
                          {
                            id: d.id,
                            data: { displayName: d.displayName, transport: d.transport } as Record<string, unknown>,
                          },
                          { onSuccess: () => setFormState(null) },
                        )
                      }
                      saving={createServer.isPending || updateServer.isPending}
                    />
                  </div>
                </ScrollArea>
              </div>
            ) : (
              <div className="flex h-full items-center justify-center">
                <p className="text-muted-foreground text-sm">{t("mcp.selectServer", "Select a server to edit")}</p>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

// ============================================================================
// List panel
// ============================================================================

function McpServerListPanel({
  servers,
  isLoading,
  error,
  activeId,
  onSelect,
  onShowAddForm,
}: {
  servers: McpServer[];
  isLoading: boolean;
  error: unknown;
  activeId: string | null;
  onSelect: (server: McpServer) => void;
  onShowAddForm: () => void;
}) {
  const { t } = useTranslation("admin");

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
      <div className="flex h-40 flex-col items-center justify-center gap-2 p-3 text-center">
        <AlertCircle className="text-destructive size-6" />
        <p className="text-destructive text-xs">
          {error instanceof Error ? error.message : t("mcp.errorLoading", "Failed to load")}
        </p>
      </div>
    );
  }

  if (servers.length === 0) {
    return (
      <div className="flex h-40 flex-col items-center justify-center gap-2 px-3 text-center">
        <p className="text-muted-foreground text-xs">{t("mcp.noSystemServers")}</p>
        <Button variant="outline" size="sm" onClick={onShowAddForm}>
          <Plus className="size-3.5" />
          {t("mcp.addServer")}
        </Button>
      </div>
    );
  }

  return (
    <ScrollArea className="min-h-0 flex-1">
      <div className="space-y-0.5 p-2">
        {servers.map((server) => (
          <button
            key={server.id}
            type="button"
            onClick={() => onSelect(server)}
            className={cn(
              "flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm transition-colors",
              activeId === server.id ? "bg-accent text-accent-foreground" : "hover:bg-accent/50",
            )}
          >
            <div className="flex size-5 shrink-0 items-center justify-center">
              {server.icon ? (
                <Icon icon={server.icon} className="size-4" />
              ) : (
                <Network className="text-muted-foreground size-4" />
              )}
            </div>
            <span className="min-w-0 flex-1 truncate">{server.displayName}</span>
            <span
              className={cn(
                "size-1.5 shrink-0 rounded-full",
                server.enabled ? "bg-green-500" : "bg-muted-foreground/40",
              )}
            />
          </button>
        ))}
      </div>
    </ScrollArea>
  );
}
