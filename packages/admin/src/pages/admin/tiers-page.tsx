import { AlertCircle, Loader2 } from "lucide-react";
import { useTranslation } from "react-i18next";

import { NavPanelHeader } from "@aibuddy/app/components/layout/nav-panel-header";
import { PageBreadcrumb } from "@aibuddy/app/components/layout/page-breadcrumb";
import { ScrollAreaShadow } from "@aibuddy/app/components/ui/scroll-area-shadow";
import { useAdminModels, useAdminSystemMcpServers, useAdminTierConfigs } from "@aibuddy/web-admin/hooks/use-admin";

import { TierConfigPanel } from "./components/tier-config-panel";

export function TiersPage() {
  const { t } = useTranslation("admin");
  const { data: models, isLoading: modelsLoading, error: modelsError } = useAdminModels();
  const { data: tierConfigs, isLoading: tiersLoading, error: tiersError } = useAdminTierConfigs();
  const { data: mcpServers, isLoading: mcpLoading, error: mcpError } = useAdminSystemMcpServers();

  const isLoading = modelsLoading || tiersLoading || mcpLoading;
  const error = modelsError || tiersError || mcpError;

  return (
    <div className="flex flex-1 flex-col overflow-hidden">
      <NavPanelHeader
        left={
          <PageBreadcrumb
            items={[
              { label: t("sidebar.title", "Admin"), href: "/admin/users" },
              { label: t("sidebar.tiers", "Tiers") },
            ]}
          />
        }
      />
      <ScrollAreaShadow className="flex-1">
        <div className="px-4 pt-3 pb-2">
          <p className="text-muted-foreground max-w-prose text-sm">{t("tiers.description")}</p>

          <div className="mt-4">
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
              <TierConfigPanel
                tierConfigs={(tierConfigs ?? []) as never[]}
                models={(models ?? []) as never[]}
                mcpServers={(mcpServers ?? []) as never[]}
              />
            )}
          </div>
        </div>
      </ScrollAreaShadow>
    </div>
  );
}
