import { useState } from "react";
import { Icon as IconifyIcon } from "@iconify/react";
import {
  AlertCircle,
  ChevronDown,
  ChevronRight,
  Key,
  Loader2,
  Network,
  RefreshCw,
  Settings,
  ShieldCheck,
  Wrench,
} from "lucide-react";
import { useTranslation } from "react-i18next";

import type { McpDiscoveredTool, McpServer } from "@zapvol/common";

import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ScrollArea } from "@/components/ui/scroll-area";
import { useDiscoverMcpTools, useMcpServerList } from "@/hooks/queries/use-mcp";

export function McpServerDetail({ serverId }: { serverId: string }) {
  const { t } = useTranslation("toolkit");
  const { data } = useMcpServerList();
  const allServers = [...(data?.system ?? []), ...(data?.user ?? [])];
  const server = allServers.find((s) => s.id === serverId);

  // Only discover tools if authorized
  const canDiscover = server?.authorized ?? false;
  const { data: tools, isLoading, error, refetch } = useDiscoverMcpTools(canDiscover ? serverId : null);

  if (!server) {
    return (
      <div className="flex h-full items-center justify-center">
        <p className="text-muted-foreground text-sm">{t("mcpServer.serverNotFound")}</p>
      </div>
    );
  }

  return (
    <ScrollArea className="h-full w-full">
      <div className="px-8 py-10">
        <div className="mx-auto w-full max-w-3xl">
          <ServerHeader server={server} />
          {canDiscover ? (
            <ToolsSection tools={tools} isLoading={isLoading} error={error} onRetry={() => refetch()} />
          ) : (
            <AuthorizationRequired server={server} />
          )}
        </div>
      </div>
    </ScrollArea>
  );
}

// ============================================================================
// Server Header
// ============================================================================

function ServerHeader({ server }: { server: McpServer }) {
  const { t } = useTranslation("toolkit");
  const isOnline = server.installed && server.enabled;

  return (
    <div className="flex items-start gap-4">
      <div className="bg-muted flex size-12 shrink-0 items-center justify-center rounded-xl">
        {server.icon ? (
          <IconifyIcon icon={server.icon} className="text-muted-foreground size-6" />
        ) : (
          <Network className="text-muted-foreground size-6" />
        )}
      </div>
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <h2 className="text-lg font-semibold">{server.displayName || server.name}</h2>
          <span className={cn("size-2 shrink-0 rounded-full", isOnline ? "bg-green-500" : "bg-muted-foreground/40")} />
        </div>
        {server.description && <p className="text-muted-foreground mt-1 text-sm">{server.description}</p>}
        <div className="text-muted-foreground mt-2 flex flex-wrap items-center gap-2 text-xs">
          <Badge variant="outline" className="text-xs font-normal">
            {server.transportType === "stdio"
              ? t("mcp.stdio")
              : server.transportType === "http"
                ? t("mcp.http")
                : t("mcp.sse")}
          </Badge>
          <Badge variant="outline" className="text-xs font-normal">
            {server.scope === "system" ? t("sidebar.system") : t("sidebar.custom")}
          </Badge>
          {server.author && (
            <span>
              {t("mcpServer.by")} {server.author}
            </span>
          )}
        </div>
      </div>
    </div>
  );
}

// ============================================================================
// Authorization Required
// ============================================================================

function AuthorizationRequired({ server }: { server: McpServer }) {
  const { t } = useTranslation("toolkit");
  const isOAuth = server.authType === "oauth";

  const handleAuthorize = () => {
    if (isOAuth) {
      window.location.href = `/api/mcp-oauth/authorize?provider=${server.name}&mcpServerId=${server.id}`;
    }
  };

  return (
    <div className="mt-8">
      <div className="flex flex-col items-center justify-center gap-4 rounded-xl border py-12">
        <div className="bg-muted flex size-12 items-center justify-center rounded-full">
          {server.installed ? (
            <Key className="text-muted-foreground size-6" />
          ) : (
            <ShieldCheck className="text-muted-foreground size-6" />
          )}
        </div>
        <div className="text-center">
          <p className="text-sm font-medium">
            {server.installed
              ? t("mcpServer.authRequired", "Authorization required")
              : t("mcpServer.installRequired", "Installation required")}
          </p>
          <p className="text-muted-foreground mt-1 max-w-xs text-xs">
            {server.installed
              ? t("mcpServer.authRequiredDesc", "This server needs authorization to access its tools.")
              : t("mcpServer.installRequiredDesc", "Install this server to discover and use its tools.")}
          </p>
        </div>
        {isOAuth ? (
          <Button size="sm" onClick={handleAuthorize}>
            <Key className="mr-1.5 size-3.5" />
            {server.installed ? t("mcpServer.reauthorize", "Re-authorize") : t("mcpServer.authorize", "Authorize")}
          </Button>
        ) : server.authType !== "none" ? (
          <Button
            size="sm"
            onClick={() => {
              /* credential form would go here */
            }}
          >
            <Key className="mr-1.5 size-3.5" />
            {t("mcpServer.configure", "Configure")}
          </Button>
        ) : (
          <Button size="sm">{t("mcpServer.install", "Install")}</Button>
        )}
      </div>
    </div>
  );
}

// ============================================================================
// Tools Section
// ============================================================================

function ToolsSection({
  tools,
  isLoading,
  error,
  onRetry,
}: {
  tools: McpDiscoveredTool[] | undefined;
  isLoading: boolean;
  error: Error | null;
  onRetry: () => void;
}) {
  const { t } = useTranslation("toolkit");
  return (
    <div className="mt-8">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <Wrench className="text-muted-foreground size-4" />
          <h3 className="text-sm font-semibold">
            {t("mcpServer.tools")}
            {tools && <span className="text-muted-foreground ml-1 font-normal">({tools.length})</span>}
          </h3>
        </div>
        <Button variant="ghost" size="sm" className="text-muted-foreground h-7 text-xs" onClick={onRetry}>
          <RefreshCw className={cn("size-3", isLoading && "animate-spin")} />
          {t("mcp.refresh")}
        </Button>
      </div>

      <div className="mt-3">
        {isLoading ? (
          <div className="flex h-40 items-center justify-center rounded-xl border">
            <div className="flex items-center gap-2">
              <Loader2 className="text-muted-foreground size-4 animate-spin" />
              <span className="text-muted-foreground text-sm">{t("mcpServer.connectingTools")}</span>
            </div>
          </div>
        ) : error ? (
          <div className="flex h-40 flex-col items-center justify-center gap-3 rounded-xl border">
            <AlertCircle className="text-destructive size-6" />
            <p className="text-destructive max-w-sm text-center text-sm">{error.message}</p>
            <Button variant="outline" size="sm" onClick={onRetry}>
              {t("mcpServer.retry")}
            </Button>
          </div>
        ) : tools && tools.length === 0 ? (
          <div className="text-muted-foreground flex h-32 items-center justify-center rounded-xl border text-sm">
            {t("mcpServer.noToolsExposed")}
          </div>
        ) : tools ? (
          <div className="divide-border divide-y rounded-xl border">
            {tools.map((tool) => (
              <ToolRow key={tool.name} tool={tool} />
            ))}
          </div>
        ) : null}
      </div>
    </div>
  );
}

// ============================================================================
// Tool Row
// ============================================================================

function ToolRow({ tool }: { tool: McpDiscoveredTool }) {
  const { t } = useTranslation("toolkit");
  const [expanded, setExpanded] = useState(false);
  const hasSchema = tool.inputSchema && Object.keys(tool.inputSchema).length > 0;
  const properties = (tool.inputSchema?.properties ?? {}) as Record<string, { type?: string; description?: string }>;
  const required = (tool.inputSchema?.required ?? []) as string[];
  const paramEntries = Object.entries(properties);

  return (
    <div className="px-4">
      <button
        className="flex w-full items-center gap-3 py-3.5 text-left"
        onClick={() => hasSchema && setExpanded(!expanded)}
      >
        <div className="bg-primary/10 flex size-8 shrink-0 items-center justify-center rounded-lg">
          <Settings className="text-primary size-4" />
        </div>
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-medium">{tool.name}</p>
          {tool.description && <p className="text-muted-foreground mt-0.5 line-clamp-2 text-xs">{tool.description}</p>}
        </div>
        {hasSchema && paramEntries.length > 0 && (
          <div className="flex items-center gap-1.5">
            <span className="text-muted-foreground text-xs">
              {t("mcpServer.params", { count: paramEntries.length })}
            </span>
            {expanded ? (
              <ChevronDown className="text-muted-foreground size-3.5" />
            ) : (
              <ChevronRight className="text-muted-foreground size-3.5" />
            )}
          </div>
        )}
      </button>

      {expanded && paramEntries.length > 0 && (
        <div className="border-border mb-3 ml-11 rounded-lg border">
          <table className="w-full text-xs">
            <thead>
              <tr className="border-border border-b">
                <th className="text-muted-foreground px-3 py-2 text-left font-medium">{t("mcpServer.parameter")}</th>
                <th className="text-muted-foreground px-3 py-2 text-left font-medium">{t("mcpServer.type")}</th>
                <th className="text-muted-foreground px-3 py-2 text-left font-medium">
                  {t("mcpServer.paramDescription")}
                </th>
              </tr>
            </thead>
            <tbody>
              {paramEntries.map(([name, schema]) => (
                <tr key={name} className="border-border border-b last:border-0">
                  <td className="px-3 py-2 font-mono">
                    {name}
                    {required.includes(name) && <span className="text-destructive ml-0.5">*</span>}
                  </td>
                  <td className="text-muted-foreground px-3 py-2">{schema.type ?? "any"}</td>
                  <td className="text-muted-foreground max-w-48 truncate px-3 py-2">{schema.description ?? "-"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
