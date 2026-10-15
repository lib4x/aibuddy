import { useState, type ReactNode } from "react";
import { AlertTriangle, ChevronDown, ChevronRight, Key, Loader2, Network, RefreshCw, Wrench } from "lucide-react";
import { useTranslation } from "react-i18next";

import type { McpServer, McpServerTool, McpToolPermission, McpToolSetting } from "@aibuddy/common";

import { cn } from "@/lib/utils";
import { CapabilityIcon } from "@/components/capability-icon";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ScrollArea } from "@/components/ui/scroll-area";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { ApiError } from "@/api";
import {
  useMcpServerList,
  useMcpServerTools,
  useRefreshMcpServerTools,
  useUpdateMcpToolSettings,
} from "@/hooks/queries/use-mcp";

import { McpIcon } from "./mcp-icon";

export function McpServerDetail({ serverId, actions }: { serverId: string; actions?: ReactNode }) {
  const { t } = useTranslation("toolkit");
  const { data } = useMcpServerList();
  const allServers = [...(data?.system ?? []), ...(data?.user ?? [])];
  const server = allServers.find((s) => s.id === serverId);

  const { data: toolsData, isLoading } = useMcpServerTools(serverId);
  const refreshMutation = useRefreshMcpServerTools();

  const authExpired = refreshMutation.error instanceof ApiError && refreshMutation.error.code === "MCP_AUTH_EXPIRED";
  const needsAuth = server?.authType !== "none" && (!server?.authorized || authExpired);

  if (!server) {
    return (
      <div className="flex h-full items-center justify-center">
        <p className="text-muted-foreground text-sm">{t("mcpServer.serverNotFound")}</p>
      </div>
    );
  }

  return (
    <ScrollArea className="h-full w-full">
      <div className="px-1 py-3 sm:px-4">
        <div className="mx-auto w-full max-w-4xl">
          <ServerHeader server={server} needsAuth={needsAuth} authExpired={authExpired} actions={actions} />
          <ToolsSection
            serverId={serverId}
            tools={toolsData?.tools}
            settings={toolsData?.settings}
            isLoading={isLoading}
            isRefreshing={refreshMutation.isPending}
            onRefresh={() => refreshMutation.mutate(serverId)}
            needsAuth={needsAuth}
          />
        </div>
      </div>
    </ScrollArea>
  );
}

// ============================================================================
// Server Header
// ============================================================================

function ServerHeader({
  server,
  needsAuth,
  authExpired,
  actions,
}: {
  server: McpServer;
  needsAuth: boolean;
  authExpired: boolean;
  actions?: ReactNode;
}) {
  const { t } = useTranslation("toolkit");
  const isOnline = server.installed && server.enabled && !needsAuth;
  const isOAuth = server.authType === "oauth";

  const handleAuthorize = () => {
    if (isOAuth) {
      window.location.href = `/api/mcp-oauth/authorize?provider=${server.name}&mcpServerId=${server.id}`;
    }
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-start gap-4">
        <CapabilityIcon detail>
          {server.icon ? (
            <McpIcon icon={server.icon} className="size-6 object-contain" />
          ) : (
            <Network className="text-muted-foreground size-6" />
          )}
        </CapabilityIcon>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <h2 className="text-lg font-semibold">{server.displayName || server.name}</h2>
            <Badge variant={isOnline ? "default" : "secondary"} className="text-2xs font-normal">
              {isOnline ? t("connectors.enabled") : t(needsAuth ? "connectors.needsAuth" : "connectors.disabled")}
            </Badge>
          </div>
          {server.description && <p className="text-muted-foreground mt-1 text-sm">{server.description}</p>}
        </div>
        {actions && <div className="flex shrink-0 items-center gap-2">{actions}</div>}
      </div>

      {needsAuth && (
        <div className="bg-muted/50 flex items-center gap-3 rounded-lg border px-4 py-3">
          <AlertTriangle className="text-muted-foreground size-4 shrink-0" />
          <p className="text-muted-foreground flex-1 text-xs">
            {authExpired
              ? t("mcpServer.authExpiredDesc")
              : !server.installed
                ? t("mcpServer.installRequiredDesc")
                : t("mcpServer.authRequiredDesc")}
          </p>
          {isOAuth ? (
            <Button size="sm" variant="outline" className="shrink-0" onClick={handleAuthorize}>
              <Key className="mr-1.5 size-3.5" />
              {authExpired || server.installed ? t("mcpServer.reauthorize") : t("mcpServer.authorize")}
            </Button>
          ) : server.authType !== "none" ? (
            <Button size="sm" variant="outline" className="shrink-0">
              <Key className="mr-1.5 size-3.5" />
              {t("mcpServer.configure")}
            </Button>
          ) : (
            <Button size="sm" variant="outline" className="shrink-0">
              {t("mcpServer.install")}
            </Button>
          )}
        </div>
      )}
    </div>
  );
}

// ============================================================================
// Tools Section
// ============================================================================

function ToolsSection({
  serverId,
  tools,
  settings,
  isLoading,
  isRefreshing,
  onRefresh,
  needsAuth,
}: {
  serverId: string;
  tools: McpServerTool[] | undefined;
  settings: McpToolSetting[] | undefined;
  isLoading: boolean;
  isRefreshing: boolean;
  onRefresh: () => void;
  needsAuth: boolean;
}) {
  const { t } = useTranslation("toolkit");
  const settingsMap = new Map(settings?.map((s) => [s.toolName, s.permission]) ?? []);
  const hasTools = tools && tools.length > 0;
  const isEmpty = tools && tools.length === 0;

  const interactiveTools = tools?.filter((t) => t.category === "interactive") ?? [];
  const readOnlyTools = tools?.filter((t) => t.category === "read_only") ?? [];
  const uncategorizedTools = tools?.filter((t) => !t.category) ?? [];
  const showCategories = interactiveTools.length > 0 || readOnlyTools.length > 0;

  return (
    <div className="mt-8">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <Wrench className="text-muted-foreground size-4" />
          <h3 className="text-sm font-semibold">{t("mcpServer.toolPermissions")}</h3>
        </div>
        <Button
          variant="ghost"
          size="sm"
          className="text-muted-foreground h-7 text-xs"
          onClick={onRefresh}
          disabled={isRefreshing || needsAuth}
        >
          <RefreshCw className={cn("size-3", isRefreshing && "animate-spin")} />
          {t("mcp.refresh")}
        </Button>
      </div>
      <p className="text-muted-foreground mt-0.5 text-xs">{t("mcpServer.toolPermissionsDesc")}</p>

      <div className="mt-4">
        {isLoading ? (
          <div className="flex h-32 items-center justify-center rounded-xl border">
            <Loader2 className="text-muted-foreground size-4 animate-spin" />
          </div>
        ) : isEmpty ? (
          <div className="flex h-32 flex-col items-center justify-center gap-3 rounded-xl border">
            <p className="text-muted-foreground text-sm">{t("mcpServer.noToolsExposed")}</p>
            {!needsAuth && (
              <Button variant="outline" size="sm" onClick={onRefresh} disabled={isRefreshing}>
                <RefreshCw className={cn("mr-1.5 size-3", isRefreshing && "animate-spin")} />
                {t("mcpServer.discoverTools")}
              </Button>
            )}
          </div>
        ) : hasTools && showCategories ? (
          <div className="space-y-2">
            {interactiveTools.length > 0 && (
              <ToolGroup
                label={t("mcpServer.interactiveTools")}
                tools={interactiveTools}
                settingsMap={settingsMap}
                serverId={serverId}
              />
            )}
            {readOnlyTools.length > 0 && (
              <ToolGroup
                label={t("mcpServer.readOnlyTools")}
                tools={readOnlyTools}
                settingsMap={settingsMap}
                serverId={serverId}
                defaultOpen
              />
            )}
            {uncategorizedTools.length > 0 && (
              <ToolGroup
                label={t("mcpServer.otherTools")}
                tools={uncategorizedTools}
                settingsMap={settingsMap}
                serverId={serverId}
                defaultOpen
              />
            )}
          </div>
        ) : hasTools ? (
          <ToolGroup
            label={t("mcpServer.tools", "Tools")}
            tools={tools}
            settingsMap={settingsMap}
            serverId={serverId}
            defaultOpen
          />
        ) : null}
      </div>
    </div>
  );
}

// ============================================================================
// Tool Group — collapsible section with group-level permission dropdown
// ============================================================================

function ToolGroup({
  label,
  tools,
  settingsMap,
  serverId,
  defaultOpen = false,
}: {
  label: string;
  tools: McpServerTool[];
  settingsMap: Map<string, McpToolPermission>;
  serverId: string;
  defaultOpen?: boolean;
}) {
  const { t } = useTranslation("toolkit");
  const [open, setOpen] = useState(defaultOpen);
  const updateSettings = useUpdateMcpToolSettings();

  const allAllowed = tools.every((tool) => (settingsMap.get(tool.name) ?? "always_allow") !== "never");
  const allDenied = tools.every((tool) => (settingsMap.get(tool.name) ?? "always_allow") === "never");
  const groupValue: McpToolPermission = allAllowed ? "always_allow" : allDenied ? "never" : "always_allow";

  const handleGroupChange = (value: McpToolPermission) => {
    updateSettings.mutate({
      serverId,
      settings: tools.map((tool) => ({ toolName: tool.name, permission: value })),
    });
  };

  return (
    <div>
      {/* Group header */}
      <div className="flex items-center gap-2 py-1.5">
        <button className="flex flex-1 items-center gap-1.5 text-left" onClick={() => setOpen(!open)}>
          {open ? (
            <ChevronDown className="text-muted-foreground size-3.5" />
          ) : (
            <ChevronRight className="text-muted-foreground size-3.5" />
          )}
          <span className="text-sm font-medium">{label}</span>
          <span className="text-muted-foreground text-xs">{tools.length}</span>
        </button>
        <SegmentedControl
          value={groupValue}
          onChange={handleGroupChange}
          options={[
            { value: "always_allow", label: t("mcpServer.alwaysAllow") },
            { value: "never", label: t("mcpServer.neverAllow") },
          ]}
        />
      </div>

      {/* Tool list */}
      {open && (
        <div className="divide-border ml-1 divide-y border-y">
          {tools.map((tool) => (
            <ToolRow
              key={tool.name}
              tool={tool}
              permission={settingsMap.get(tool.name) ?? "always_allow"}
              serverId={serverId}
            />
          ))}
        </div>
      )}
    </div>
  );
}

// ============================================================================
// Tool Row — compact: name + permission icons
// ============================================================================

function ToolRow({
  tool,
  permission,
  serverId,
}: {
  tool: McpServerTool;
  permission: McpToolPermission;
  serverId: string;
}) {
  const { t } = useTranslation("toolkit");
  const updateSettings = useUpdateMcpToolSettings();

  return (
    <div className="flex items-center gap-3 py-2.5 pr-2 pl-5">
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm">{tool.name}</p>
        {tool.description && <p className="text-muted-foreground mt-0.5 line-clamp-1 text-xs">{tool.description}</p>}
      </div>
      <SegmentedControl
        value={permission}
        onChange={(value) => {
          updateSettings.mutate({
            serverId,
            settings: [{ toolName: tool.name, permission: value }],
          });
        }}
        options={[
          { value: "always_allow", label: t("mcpServer.alwaysAllow") },
          { value: "ask", label: t("mcpServer.askFirst") },
          { value: "never", label: t("mcpServer.neverAllow") },
        ]}
      />
    </div>
  );
}
