import { useState } from "react";
import { AlertCircle, Box, Loader2, Plus } from "lucide-react";
import { useTranslation } from "react-i18next";

import { Island } from "@/components/layout/island";
import { NavPanelHeader } from "@/components/layout/nav-panel-header";
import { PageBreadcrumb } from "@/components/layout/page-breadcrumb";
import { Button } from "@/components/ui/button";
import { ScrollAreaShadow } from "@/components/ui/scroll-area-shadow";
import { useAdminModels } from "@/hooks/queries/use-admin";

import { AddModelDialog, ModelListPanel, type AdminModel } from "./components/model-list-panel";

export function ModelsPage() {
  const { t } = useTranslation("admin");
  const { data: models, isLoading, error } = useAdminModels();
  const [addOpen, setAddOpen] = useState(false);

  const modelList = (models ?? []) as AdminModel[];

  return (
    <Island className="flex flex-1 flex-col">
      <NavPanelHeader
        left={
          <PageBreadcrumb
            items={[
              { label: t("sidebar.title", "Admin"), href: "/admin/users" },
              { label: t("sidebar.models", "Models") },
            ]}
          />
        }
        right={
          <Button variant="outline" size="sm" className="h-8" onClick={() => setAddOpen(true)}>
            <Plus className="size-4" />
            {t("models.addModel")}
          </Button>
        }
      />

      <ScrollAreaShadow className="flex-1">
        <div className="px-5 py-2">
          <div className="mx-auto w-full max-w-5xl">
            <p className="text-muted-foreground text-sm">{t("models.description")}</p>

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
              ) : modelList.length === 0 ? (
                <div className="text-muted-foreground flex h-40 flex-col items-center justify-center rounded-xl border text-sm">
                  <Box className="mb-2 size-8 opacity-40" />
                  <p>{t("models.noModels")}</p>
                </div>
              ) : (
                <ModelListPanel models={modelList} />
              )}
            </div>
          </div>
        </div>
      </ScrollAreaShadow>

      <AddModelDialog open={addOpen} onOpenChange={setAddOpen} />
    </Island>
  );
}
