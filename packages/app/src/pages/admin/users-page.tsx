import { Download } from "lucide-react";
import { useTranslation } from "react-i18next";

import { Island } from "@/components/layout/island";
import { NavPanelHeader } from "@/components/layout/nav-panel-header";
import { PageBreadcrumb } from "@/components/layout/page-breadcrumb";
import { Button } from "@/components/ui/button";

import { UsersDatatable } from "./components/users-datatable";

export function UsersPage() {
  const { t } = useTranslation("admin");

  return (
    <Island className="flex flex-1 flex-col">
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
      <div className="flex min-h-0 flex-1 flex-col">
        <UsersDatatable />
      </div>
    </Island>
  );
}
