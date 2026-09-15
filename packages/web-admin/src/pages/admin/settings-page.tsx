import { useEffect, useState } from "react";
import { Loader2, Save, Server } from "lucide-react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";

import type { PlanningMode } from "@aibuddy/common";
import { NavPanelHeader } from "@aibuddy/app/components/layout/nav-panel-header";
import { PageBreadcrumb } from "@aibuddy/app/components/layout/page-breadcrumb";
import { Button } from "@aibuddy/app/components/ui/button";
import { ScrollAreaShadow } from "@aibuddy/app/components/ui/scroll-area-shadow";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@aibuddy/app/components/ui/select";
import { useAdminModels, useAdminSettings, useUpdateAdminSettings } from "@aibuddy/web-admin/hooks/use-admin";

type ModelRow = { slug: string; name: string; provider: string; enabled?: boolean };

/**
 * Global settings — the deployment-wide defaults a SERVER-created task binds (coaches / background
 * passes have no client to pick a model/planning). Admin picks a platform model + planning mode; the
 * startup detection only fills these when unset/dangling, so an admin choice is authoritative.
 */
export function SettingsPage() {
  const { t } = useTranslation("admin");
  const { data: settings, isLoading } = useAdminSettings();
  const { data: models } = useAdminModels();
  const update = useUpdateAdminSettings();

  const [modelSlug, setModelSlug] = useState("");
  const [planning, setPlanning] = useState<PlanningMode>("metronome");

  useEffect(() => {
    if (settings) {
      setModelSlug(settings.defaultModelSlug ?? "");
      setPlanning(settings.defaultPlanningMode);
    }
  }, [settings]);

  const modelRows = ((models ?? []) as ModelRow[]).filter((m) => m.enabled !== false);

  const onSave = () => {
    update.mutate(
      {
        defaultModelSlug: modelSlug || null,
        defaultModelProvider: modelSlug ? "platform" : null,
        defaultPlanningMode: planning,
      },
      {
        // The save is near-instant, so the pending state barely flashes — a toast is
        // the visible confirmation the user was missing.
        onSuccess: () => toast.success(t("settings.saved", "Saved")),
        onError: () => toast.error(t("settings.saveFailed", "Couldn't save — try again")),
      },
    );
  };

  return (
    <div className="flex flex-1 flex-col overflow-hidden">
      <NavPanelHeader
        left={
          <PageBreadcrumb
            items={[
              { label: t("sidebar.title", "Admin"), href: "/admin/users" },
              { label: t("sidebar.settings", "Settings") },
            ]}
          />
        }
      />
      <ScrollAreaShadow className="flex-1">
        <div className="p-6">
          <div className="mx-auto max-w-3xl space-y-6">
            {/* Page hero — gives the page an identity, not just a breadcrumb. */}
            <header className="space-y-1">
              <h1 className="text-xl font-semibold">{t("sidebar.settings", "Settings")}</h1>
              <p className="text-muted-foreground max-w-prose text-sm">
                {t(
                  "settings.description",
                  "Deployment-wide defaults that server-created tasks (coaches, background passes) bind when there is no client to pick a model or planning mode.",
                )}
              </p>
            </header>

            {isLoading ? (
              <div className="flex h-40 items-center justify-center">
                <Loader2 className="text-muted-foreground size-6 animate-spin" />
              </div>
            ) : (
              // `.card` follows the skin setting (bordered / shadow). Header + rows + footer
              // give the two settings real structure instead of floating in the column.
              <div className="card rounded-xl">
                <div className="flex items-start gap-3 border-b px-5 py-4">
                  <div className="bg-primary/10 text-primary flex size-9 shrink-0 items-center justify-center rounded-md">
                    <Server className="size-4" />
                  </div>
                  <div className="min-w-0">
                    <p className="text-sm font-semibold">{t("settings.sectionTitle", "Server defaults")}</p>
                    <p className="text-muted-foreground mt-0.5 text-xs">
                      {t(
                        "settings.sectionDesc",
                        "Applied to new tasks that run without a client — coaches and background passes.",
                      )}
                    </p>
                  </div>
                </div>

                <div className="divide-y px-5">
                  <div className="flex items-center justify-between gap-6 py-4">
                    <div className="min-w-0">
                      <p className="text-sm font-medium">{t("settings.defaultModel", "Default model")}</p>
                      <p className="text-muted-foreground mt-1 text-xs">
                        {t(
                          "settings.defaultModelHint",
                          "Bound as a platform model. On a BYOK-only deployment (e.g. desktop) this is auto-detected to the user's own model instead.",
                        )}
                      </p>
                    </div>
                    <div className="shrink-0">
                      <Select value={modelSlug} onValueChange={setModelSlug}>
                        <SelectTrigger className="w-56">
                          <SelectValue placeholder={t("settings.selectModel", "Select a model")} />
                        </SelectTrigger>
                        <SelectContent>
                          {modelRows.map((m) => (
                            <SelectItem key={m.slug} value={m.slug}>
                              {m.name}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                  </div>

                  <div className="flex items-center justify-between gap-6 py-4">
                    <div className="min-w-0">
                      <p className="text-sm font-medium">{t("settings.defaultPlanning", "Default planning mode")}</p>
                      <p className="text-muted-foreground mt-1 text-xs">
                        {t("settings.planningHint", "How the agent breaks work into steps and paces itself.")}
                      </p>
                    </div>
                    <div className="shrink-0">
                      <Select value={planning} onValueChange={(v) => setPlanning(v as PlanningMode)}>
                        <SelectTrigger className="w-56">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="metronome">{t("settings.planning.metronome", "Metronome")}</SelectItem>
                          <SelectItem value="classic">{t("settings.planning.classic", "Classic")}</SelectItem>
                          <SelectItem value="none">{t("settings.planning.none", "Direct")}</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                  </div>
                </div>

                <div className="flex items-center justify-end border-t px-5 py-3">
                  <Button onClick={onSave} disabled={update.isPending} className="gap-1.5">
                    {update.isPending ? <Loader2 className="size-4 animate-spin" /> : <Save className="size-4" />}
                    {t("settings.save", "Save")}
                  </Button>
                </div>
              </div>
            )}
          </div>
        </div>
      </ScrollAreaShadow>
    </div>
  );
}
