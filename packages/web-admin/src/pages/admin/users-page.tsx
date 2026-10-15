import { useTranslation } from "react-i18next";

import { NavPanelHeader } from "@aibuddy/app/components/layout/nav-panel-header";
import { PageBreadcrumb } from "@aibuddy/app/components/layout/page-breadcrumb";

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
      />
      <div className="mx-auto flex min-h-0 w-full max-w-screen-2xl flex-1 flex-col px-4 pt-0 pb-2 sm:px-6">
        <UsersDatatable />
      </div>
    </div>
  );
}
