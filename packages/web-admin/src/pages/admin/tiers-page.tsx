import { AlertCircle, RefreshCw } from "lucide-react";
import { useTranslation } from "react-i18next";

import { NavPanelHeader } from "@aibuddy/app/components/layout/nav-panel-header";
import { PageBreadcrumb } from "@aibuddy/app/components/layout/page-breadcrumb";
import { Button } from "@aibuddy/app/components/ui/button";
import { ScrollAreaShadow } from "@aibuddy/app/components/ui/scroll-area-shadow";
import { Skeleton } from "@aibuddy/app/components/ui/skeleton";
import { useAdminModels, useAdminTierConfigs } from "@aibuddy/web-admin/hooks/use-admin";

import { TierConfigPanel, type AdminModel, type AdminTierConfig } from "./components/tier-config-panel";

export function TiersPage() {
  const { t } = useTranslation("admin");
  const modelsQuery = useAdminModels();
  const tiersQuery = useAdminTierConfigs();
  const { data: models, isLoading: modelsLoading, error: modelsError } = modelsQuery;
  const { data: tierConfigs, isLoading: tiersLoading, error: tiersError } = tiersQuery;

  const isLoading = modelsLoading || tiersLoading;
  const error = modelsError || tiersError;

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
        <div className="mx-auto w-full max-w-7xl px-4 py-6 sm:px-6 lg:px-8">
          <h1 className="text-xl font-semibold tracking-tight">{t("tiers.title")}</h1>
          <p className="text-muted-foreground mt-2 max-w-prose text-sm leading-relaxed">{t("tiers.description")}</p>

          <div className="mt-6">
            {isLoading ? (
              <div
                className="card divide-border divide-y overflow-hidden rounded-xl"
                role="status"
                aria-label={t("tiers.loading")}
              >
                {[0, 1, 2].map((row) => (
                  <div key={row} className="grid gap-6 p-6 sm:grid-cols-4">
                    <Skeleton className="h-12 w-32" />
                    <Skeleton className="h-12 w-24" />
                    <Skeleton className="h-12 w-28" />
                    <Skeleton className="h-12 w-full" />
                  </div>
                ))}
              </div>
            ) : error ? (
              <div
                role="alert"
                className="card flex min-h-48 flex-col items-center justify-center gap-3 rounded-xl p-6"
              >
                <AlertCircle className="text-destructive size-8" />
                <p className="text-sm">{t("tiers.loadError")}</p>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={modelsQuery.isFetching || tiersQuery.isFetching}
                  onClick={() => {
                    void modelsQuery.refetch();
                    void tiersQuery.refetch();
                  }}
                >
                  <RefreshCw className="size-3.5" />
                  {t("tiers.retry")}
                </Button>
              </div>
            ) : (
              <TierConfigPanel
                tierConfigs={(tierConfigs ?? []) as AdminTierConfig[]}
                models={(models ?? []) as AdminModel[]}
              />
            )}
          </div>
        </div>
      </ScrollAreaShadow>
    </div>
  );
}
