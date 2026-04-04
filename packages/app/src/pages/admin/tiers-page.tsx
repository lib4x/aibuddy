import { AlertCircle, Loader2 } from "lucide-react";
import { useTranslation } from "react-i18next";

import { Island } from "@/components/layout/island";
import { NavPanelHeader } from "@/components/layout/nav-panel-header";
import { PageBreadcrumb } from "@/components/layout/page-breadcrumb";
import { ScrollAreaShadow } from "@/components/ui/scroll-area-shadow";
import { useAdminModels, useAdminSystemMcpServers, useAdminTierConfigs } from "@/hooks/queries/use-admin";

import { TierConfigPanel } from "./components/tier-config-panel";

export function TiersPage() {
  const { t } = useTranslation("admin");
  const { data: models, isLoading: modelsLoading, error: modelsError } = useAdminModels();
  const { data: tierConfigs, isLoading: tiersLoading, error: tiersError } = useAdminTierConfigs();
  const { data: mcpServers, isLoading: mcpLoading, error: mcpError } = useAdminSystemMcpServers();

  const isLoading = modelsLoading || tiersLoading || mcpLoading;
  const error = modelsError || tiersError || mcpError;

  return (
    <Island className="flex flex-1 flex-col">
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
        <div className="px-5 py-2">
          <div className="mx-auto w-full max-w-5xl">
            <p className="text-muted-foreground text-sm">{t("tiers.description")}</p>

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
              ) : (
                <TierConfigPanel
                  tierConfigs={(tierConfigs ?? []) as never[]}
                  models={(models ?? []) as never[]}
                  mcpServers={(mcpServers ?? []) as never[]}
                />
              )}
            </div>
          </div>
        </div>
      </ScrollAreaShadow>
    </Island>
  );
}
