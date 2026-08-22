import { Download } from "lucide-react";
import { useTranslation } from "react-i18next";

import { NavPanelHeader } from "@aibuddy/app/components/layout/nav-panel-header";
import { PageBreadcrumb } from "@aibuddy/app/components/layout/page-breadcrumb";
import { Button } from "@aibuddy/app/components/ui/button";

import { UsersDatatable } from "./components/users-datatable";

export function UsersPage() {
  const { t } = useTranslation("admin");

  return (
    <div className="flex flex-1 flex-col overflow-hidden">
      <NavPanelHeader
        left={
          <PageBreadcrumb
            items={[
              { label: t("sidebar.title", "Admin"), href: "/admin/users" },
              { label: t("sidebar.users", "Users") },
            ]}
          />
        }
        right={
          <Button variant="outline" size="sm" className="h-8">
            <Download className="size-4" />
            {t("users.export", "Export")}
          </Button>
        }
      />
      <div className="flex min-h-0 flex-1 flex-col px-4 pt-0 pb-2">
        <UsersDatatable />
      </div>
    </div>
  );
}
