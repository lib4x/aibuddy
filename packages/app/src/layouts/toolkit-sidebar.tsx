import { Icon as IconifyIcon } from "@iconify/react";
import type { LucideIcon } from "lucide-react";
import { Key, LayoutGrid, Network, Notebook, Unplug } from "lucide-react";
import { useTranslation } from "react-i18next";

import type { McpServer } from "@zapvol/common";
import { SUPPORTED_PROVIDERS } from "@zapvol/common";

import { cn } from "@/lib/utils";
import { ScrollArea } from "@/components/ui/scroll-area";
import { SidebarContent, SidebarFooter } from "@/components/ui/sidebar";
import { Skeleton } from "@/components/ui/skeleton";
import { useRouter } from "@/context/router-context";
import { useApiKeyList } from "@/hooks/queries/use-api-key";
import { useMcpServerList } from "@/hooks/queries/use-mcp";
import { ModuleSidebar } from "@/layouts/module-sidebar";
import { SkillSidebarContent } from "@/pages/toolkit/components/skill-sidebar-nav";
import { useToolkitStore } from "@/pages/toolkit/store/toolkit-store";

const TOOLKIT_TABS: Array<{ id: string; labelKey: string; icon: LucideIcon | string; href: string }> = [
  { id: "skills", labelKey: "sidebar.skills", icon: Notebook, href: "/toolkit/skills" },
  { id: "api-keys", labelKey: "sidebar.keys", icon: Key, href: "/toolkit/api-keys" },
  { id: "mcp", labelKey: "sidebar.mcp", icon: "mdi:puzzle-outline", href: "/toolkit/mcp" },
];

function getActiveTab(pathname: string) {
  return TOOLKIT_TABS.find((tab) => pathname.startsWith(tab.href))?.id ?? "skills";
}

export function ToolkitSidebar() {
  const { t } = useTranslation("toolkit");
  const { pathname, navigate } = useRouter();
  const activeTab = getActiveTab(pathname);

  return (
    <ModuleSidebar title={t("sidebar.title")}>
      {/* Content area */}
      <div className="min-h-0 flex-1 overflow-hidden group-data-[collapsible=icon]:invisible">
        {activeTab === "skills" && <SkillSidebarContent />}
        {activeTab === "api-keys" && <ApiKeysSidebarContent />}
        {activeTab === "mcp" && <McpSidebarContent />}
      </div>

      {/* Bottom tab bar */}
      <SidebarFooter className="p-0">
        <div className="px-2 py-2 group-data-[collapsible=icon]:px-1">
          <div className="bg-secondary flex rounded-lg p-1 group-data-[collapsible=icon]:flex-col">
            {TOOLKIT_TABS.map((tab) => (
              <button
                key={tab.id}
                onClick={() => navigate(tab.href)}
                className={cn(
                  "flex flex-1 items-center justify-center gap-1.5 rounded-md px-2 py-1.5 text-xs font-medium transition-all",
                  "group-data-[collapsible=icon]:py-2",
                  activeTab === tab.id
                    ? "bg-popover text-popover-foreground shadow-sm"
                    : "text-muted-foreground hover:text-foreground",
                )}
                title={t(tab.labelKey)}
              >
                {typeof tab.icon === "string" ? (
                  <IconifyIcon icon={tab.icon} className="size-3.5 shrink-0 group-data-[collapsible=icon]:size-4" />
                ) : (
                  <tab.icon className="size-3.5 shrink-0 group-data-[collapsible=icon]:size-4" />
                )}
                <span className="group-data-[collapsible=icon]:hidden">{t(tab.labelKey)}</span>
              </button>
            ))}
          </div>
        </div>
      </SidebarFooter>
    </ModuleSidebar>
  );
}

// ============================================================================
// API Keys sidebar content
// ============================================================================

function ApiKeysSidebarContent() {
  const { t } = useTranslation("toolkit");
  const { activeProvider, setActiveProvider } = useToolkitStore();

  const { data: apiKeys = [], isLoading } = useApiKeyList();
  const keySet = new Set(apiKeys.map((k) => k.provider));

  const handleSelect = (providerId: string | null) => {
    if (providerId === activeProvider) {
      setActiveProvider(null);
    } else {
      setActiveProvider(providerId);
    }
  };

  const configured = SUPPORTED_PROVIDERS.filter((p) => keySet.has(p.id));
  const unconfigured = SUPPORTED_PROVIDERS.filter((p) => !keySet.has(p.id));

  return (
    <div className="flex h-full flex-col overflow-hidden">
      <SidebarContent>
        {isLoading ? (
          <div className="space-y-1.5 p-2">
            {Array.from({ length: 4 }).map((_, i) => (
              <Skeleton key={i} className="h-9 w-full" />
            ))}
          </div>
        ) : (
          <ScrollArea className="h-full">
            <div className="space-y-3 p-2">
              {/* Overview */}
              <button
                className={cn(
                  "flex w-full items-center gap-2.5 rounded-md px-2.5 py-2 text-left text-sm transition-colors",
                  !activeProvider ? "bg-accent text-accent-foreground" : "hover:bg-accent/50",
                )}
                onClick={() => handleSelect(null)}
              >
                <LayoutGrid className="text-muted-foreground size-4 shrink-0" />
                <span>{t("sidebar.overview")}</span>
              </button>

              {/* Configured */}
              {configured.length > 0 && (
                <div>
                  <p className="text-muted-foreground px-2.5 pb-1 text-[10px] font-medium tracking-wide uppercase">
                    {t("sidebar.configured")}
                  </p>
                  {configured.map((p) => {
                    const key = apiKeys.find((k) => k.provider === p.id);
                    return (
                      <button
                        key={p.id}
                        className={cn(
                          "flex w-full items-center gap-2.5 rounded-md px-2.5 py-2 text-left text-sm transition-colors",
                          activeProvider === p.id ? "bg-accent text-accent-foreground" : "hover:bg-accent/50",
                        )}
                        onClick={() => handleSelect(p.id)}
                      >
                        <img
                          alt={p.name}
                          src={`https://models.dev/logos/${p.id}.svg`}
                          className="size-4 shrink-0 dark:invert"
                        />
                        <span className="min-w-0 flex-1 truncate">{p.name}</span>
                        <span
                          className={cn(
                            "size-1.5 shrink-0 rounded-full",
                            key?.enabled ? "bg-green-500" : "bg-muted-foreground/40",
                          )}
                        />
                      </button>
                    );
                  })}
                </div>
              )}

              {/* Available */}
              {unconfigured.length > 0 && (
                <div>
                  <p className="text-muted-foreground px-2.5 pb-1 text-[10px] font-medium tracking-wide uppercase">
                    {t("sidebar.available")}
                  </p>
                  {unconfigured.map((p) => (
                    <button
                      key={p.id}
                      className={cn(
                        "flex w-full items-center gap-2.5 rounded-md px-2.5 py-2 text-left text-sm transition-colors",
                        activeProvider === p.id ? "bg-accent text-accent-foreground" : "hover:bg-accent/50",
                      )}
                      onClick={() => handleSelect(p.id)}
                    >
                      <img
                        alt={p.name}
                        src={`https://models.dev/logos/${p.id}.svg`}
                        className="size-4 shrink-0 dark:invert"
                      />
                      <span className="min-w-0 flex-1 truncate">{p.name}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          </ScrollArea>
        )}
      </SidebarContent>
    </div>
  );
}

// ============================================================================
// MCP sidebar content
// ============================================================================

function McpSidebarContent() {
  const { t } = useTranslation("toolkit");
  const { activeServerId, setActiveServerId } = useToolkitStore();

  const { data, isLoading } = useMcpServerList();

  const systemServers = data?.system ?? [];
  const userServers = data?.user ?? [];

  const handleSelect = (serverId: string | null) => {
    if (serverId === activeServerId) {
      setActiveServerId(null);
    } else {
      setActiveServerId(serverId);
    }
  };

  return (
    <div className="flex h-full flex-col overflow-hidden">
      <SidebarContent>
        {isLoading ? (
          <div className="space-y-1.5 p-2">
            {Array.from({ length: 4 }).map((_, i) => (
              <Skeleton key={i} className="h-9 w-full" />
            ))}
          </div>
        ) : (
          <ScrollArea className="h-full">
            <div className="space-y-3 p-2">
              {/* Overview */}
              <button
                className={cn(
                  "flex w-full items-center gap-2.5 rounded-md px-2.5 py-2 text-left text-sm transition-colors",
                  !activeServerId ? "bg-accent text-accent-foreground" : "hover:bg-accent/50",
                )}
                onClick={() => handleSelect(null)}
              >
                <LayoutGrid className="text-muted-foreground size-4 shrink-0" />
                <span>{t("sidebar.overview")}</span>
              </button>

              {/* Custom */}
              {userServers.length > 0 && (
                <div>
                  <p className="text-muted-foreground px-2.5 pb-1 text-[10px] font-medium tracking-wide uppercase">
                    {t("sidebar.custom")}
                  </p>
                  {userServers.map((server) => (
                    <McpServerItem
                      key={server.id}
                      server={server}
                      active={activeServerId === server.id}
                      onSelect={() => handleSelect(server.id)}
                    />
                  ))}
                </div>
              )}

              {/* System */}
              {systemServers.length > 0 && (
                <div>
                  <p className="text-muted-foreground px-2.5 pb-1 text-[10px] font-medium tracking-wide uppercase">
                    {t("sidebar.system")}
                  </p>
                  {systemServers.map((server) => (
                    <McpServerItem
                      key={server.id}
                      server={server}
                      active={activeServerId === server.id}
                      onSelect={() => handleSelect(server.id)}
                    />
                  ))}
                </div>
              )}

              {/* Empty state */}
              {userServers.length === 0 && systemServers.length === 0 && (
                <div className="text-muted-foreground flex flex-col items-center gap-2 py-8 text-xs">
                  <Unplug className="size-8 opacity-40" />
                  <p>{t("sidebar.noServersConfigured")}</p>
                </div>
              )}
            </div>
          </ScrollArea>
        )}
      </SidebarContent>
    </div>
  );
}

function McpServerItem({ server, active, onSelect }: { server: McpServer; active: boolean; onSelect: () => void }) {
  const isOnline = server.installed && server.enabled;

  return (
    <button
      className={cn(
        "flex w-full items-center gap-2.5 rounded-md px-2.5 py-2 text-left text-sm transition-colors",
        active ? "bg-accent text-accent-foreground" : "hover:bg-accent/50",
      )}
      onClick={onSelect}
    >
      {server.icon ? (
        <IconifyIcon icon={server.icon} className="text-muted-foreground size-4 shrink-0" />
      ) : (
        <Network className="text-muted-foreground size-4 shrink-0" />
      )}
      <span className="min-w-0 flex-1 truncate">{server.displayName || server.name}</span>
      <span className={cn("size-1.5 shrink-0 rounded-full", isOnline ? "bg-green-500" : "bg-muted-foreground/40")} />
    </button>
  );
}
