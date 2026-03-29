import { useTranslation } from "react-i18next";

import { Island } from "@/components/layout/island";
import { NavPanelHeader } from "@/components/layout/nav-panel-header";
import { PageBreadcrumb } from "@/components/layout/page-breadcrumb";

export function ProjectsPage() {
  const { t } = useTranslation("admin");

  return (
    <Island className="flex flex-1 flex-col">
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
    </Island>
  );
}
