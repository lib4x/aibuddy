import { useState } from "react";
import { Plus } from "lucide-react";
import { useTranslation } from "react-i18next";

import { NavPanelHeader } from "@aibuddy/app/components/layout/nav-panel-header";
import { PageBreadcrumb } from "@aibuddy/app/components/layout/page-breadcrumb";
import { Button } from "@aibuddy/app/components/ui/button";

import { AddModelDialog, ModelsDatatable } from "./components/models-datatable";

export function ModelsPage() {
  const { t } = useTranslation("admin");
  const [addOpen, setAddOpen] = useState(false);

  return (
    <div className="flex flex-1 flex-col overflow-hidden">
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
      <div className="flex min-h-0 flex-1 flex-col px-4 pt-0 pb-2">
        <ModelsDatatable />
      </div>

      <AddModelDialog open={addOpen} onOpenChange={setAddOpen} />
    </div>
  );
}
