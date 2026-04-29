import { useTranslation } from "react-i18next";

import { NavPanelHeader } from "@/components/layout/nav-panel-header";
import { PageBreadcrumb } from "@/components/layout/page-breadcrumb";

export function ProjectsPage() {
  const { t } = useTranslation("admin");

  return (
    <div className="flex flex-1 flex-col overflow-hidden">
      <NavPanelHeader
        left={
          <PageBreadcrumb
            items={[
              { label: t("sidebar.title", "Admin"), href: "/admin/users" },
              { label: t("sidebar.projects", "Projects") },
            ]}
          />
        }
      />
      <div className="text-muted-foreground flex flex-1 items-center justify-center text-sm">
        {t("projects.comingSoon")}
      </div>
    </div>
  );
}
