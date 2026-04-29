import { useTranslation } from "react-i18next";

import { NavPanelHeader } from "@/components/layout/nav-panel-header";
import { PageBreadcrumb } from "@/components/layout/page-breadcrumb";

import { SkillDetailPanel } from "./components/skill-detail-panel";
import { useSkillStore } from "./store/skill-store";

export function SkillsPage() {
  const { t } = useTranslation("toolkit");
  const { selectedSkill } = useSkillStore();

  return (
    <div className="flex flex-1 flex-col overflow-hidden">
      <NavPanelHeader
        left={
          <PageBreadcrumb
            items={[{ label: t("skills.breadcrumbToolkit"), href: "/toolkit/skills" }, { label: t("skills.title") }]}
          />
        }
      />
      <div className="min-h-0 flex-1 p-4 pt-0">
        <div className={selectedSkill ? "bg-card h-full overflow-hidden rounded-xl border shadow-sm" : "h-full"}>
          <SkillDetailPanel />
        </div>
      </div>
    </div>
  );
}
