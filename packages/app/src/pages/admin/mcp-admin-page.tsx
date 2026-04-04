import { useState, useTransition } from "react";
import { Icon } from "@iconify/react";
import { AlertCircle, Loader2, Network, Plus, SquarePen } from "lucide-react";
import { useTranslation } from "react-i18next";

import type { McpServer, McpTransportConfig } from "@zapvol/common";

import { Island } from "@/components/layout/island";
import { NavPanelHeader } from "@/components/layout/nav-panel-header";
import { PageBreadcrumb } from "@/components/layout/page-breadcrumb";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ScrollArea } from "@/components/ui/scroll-area";
import { ScrollAreaShadow } from "@/components/ui/scroll-area-shadow";
import { Switch } from "@/components/ui/switch";
import {
  useAdminCreateSystemMcpServer,
  useAdminSystemMcpServers,
  useAdminUpdateSystemMcpServer,
} from "@/hooks/queries/use-admin";
import { McpAddServerForm } from "@/pages/toolkit/components/mcp-add-server-form";

export function McpAdminPage() {
  const { t } = useTranslation("admin");
  const { data: servers, isLoading, error } = useAdminSystemMcpServers();
  const createServer = useAdminCreateSystemMcpServer();
  const updateServer = useAdminUpdateSystemMcpServer();

  const [formState, setFormState] = useState<null | "add" | McpServer>(null);
  const [, startTransition] = useTransition();

  const showAddForm = () => startTransition(() => setFormState("add"));
  const showEditForm = (server: McpServer) => startTransition(() => setFormState(server));

  // Add/Edit form view
  if (formState !== null) {
    const editingServer = formState === "add" ? undefined : formState;
    return (
      <Island className="flex flex-1 flex-col">
        <NavPanelHeader
          left={
            <PageBreadcrumb
              items={[{ label: t("sidebar.title", "Admin"), href: "/admin/users" }, { label: t("sidebar.mcp", "MCP") }]}
            />
          }
        />
        <ScrollArea className="flex-1">
          <div className="px-5 py-2">
            <div className="mx-auto w-full max-w-5xl">
              <McpAddServerForm
                editingServer={editingServer}
                onBack={() => setFormState(null)}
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
          </div>
        </ScrollArea>
      </Island>
    );
  }

  // Server list view
  const serverList = (servers ?? []) as McpServer[];

  return (
    <Island className="flex flex-1 flex-col">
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
      <ScrollAreaShadow className="flex-1">
        <div className="px-5 py-2">
          <div className="mx-auto w-full max-w-5xl">
            <p className="text-muted-foreground text-sm">{t("mcp.description")}</p>

            <div className="mt-5">
              {isLoading ? (
                <div className="flex h-40 items-center justify-center">
                  <Loader2 className="text-muted-foreground size-6 animate-spin" />
                </div>
              ) : error ? (
                <div className="flex h-40 flex-col items-center justify-center gap-2">
                  <AlertCircle className="text-destructive size-8" />
                  <p className="text-destructive text-sm">{error.message}</p>
                </div>
              ) : serverList.length === 0 ? (
                <div className="text-muted-foreground flex h-40 flex-col items-center justify-center rounded-xl border text-sm">
                  <Network className="mb-2 size-8 opacity-40" />
                  <p>{t("mcp.noSystemServers")}</p>
                  <Button variant="outline" size="sm" className="mt-3" onClick={showAddForm}>
                    <Plus className="size-4" />
                    {t("mcp.addServer")}
                  </Button>
                </div>
              ) : (
                <div className="border-border rounded-xl border">
                  <div className="divide-border divide-y px-5">
                    {serverList.map((server) => (
                      <AdminMcpServerRow
                        key={server.id}
                        server={server}
                        onEdit={() => showEditForm(server)}
                        onToggleEnabled={(enabled) => updateServer.mutate({ id: server.id, data: { enabled } })}
                      />
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      </ScrollAreaShadow>
    </Island>
  );
}

function AdminMcpServerRow({
  server,
  onEdit,
  onToggleEnabled,
}: {
  server: McpServer;
  onEdit: () => void;
  onToggleEnabled: (enabled: boolean) => void;
}) {
  return (
    <div className="flex items-center justify-between py-4">
      <div className="flex min-w-0 flex-1 items-center gap-3.5">
        <div className="bg-muted flex size-10 items-center justify-center rounded-xl">
          {server.icon ? (
            <Icon icon={server.icon} className="size-5" />
          ) : (
            <Network className="text-muted-foreground size-5" />
          )}
        </div>
        <div>
          <div className="flex items-center gap-2">
            <p className="text-sm font-semibold">{server.displayName}</p>
            <Badge variant="outline" className="text-[10px]">
              {server.transportType === "stdio" ? "Stdio" : server.transportType === "http" ? "HTTP" : "SSE"}
            </Badge>
            {server.minTier && (
              <Badge variant="secondary" className="text-[10px]">
                {server.minTier}
              </Badge>
            )}
          </div>
          {server.description && <p className="text-muted-foreground mt-0.5 text-xs">{server.description}</p>}
          {server.author && <p className="text-muted-foreground text-xs">by {server.author}</p>}
        </div>
      </div>
      <div className="flex items-center gap-2">
        <Button variant="ghost" size="icon-sm" className="text-muted-foreground" onClick={onEdit}>
          <SquarePen className="size-4" />
        </Button>
        <Switch checked={server.enabled} onCheckedChange={onToggleEnabled} />
      </div>
    </div>
  );
}
