import { CloudUpload } from "lucide-react";
import { useTranslation } from "react-i18next";

import { NavPanelHeader } from "@/components/layout/nav-panel-header";
import { PageBreadcrumb } from "@/components/layout/page-breadcrumb";
import { Button } from "@/components/ui/button";
import { usePlatform } from "@/context/platform-context";

import { SkillDetailPanel } from "./components/skill-detail-panel";
import { SkillUploadDialog } from "./components/skill-upload-dialog";
import { useSkillStore } from "./store/skill-store";

export function SkillsPage() {
  const { t } = useTranslation("toolkit");
  const platform = usePlatform();
  const selectedSkill = useSkillStore((s) => s.selectedSkill);
  const uploadOpen = useSkillStore((s) => s.uploadOpen);
  const setUploadOpen = useSkillStore((s) => s.setUploadOpen);

  // Upload is web-only for v1 — desktop's IPC + file-pick UX is a follow-up.
  // The dialog code path is platform-agnostic; we just gate the trigger.
  const showUpload = platform === "web";

  return (
    <div className="flex flex-1 flex-col overflow-hidden">
      <NavPanelHeader
        left={
          <PageBreadcrumb
            items={[{ label: t("skills.breadcrumbToolkit"), href: "/toolkit/skills" }, { label: t("skills.title") }]}
          />
        }
        right={
          showUpload ? (
            <Button size="sm" variant="outline" onClick={() => setUploadOpen(true)}>
              <CloudUpload className="size-3.5" />
              {t("skills.upload.action")}
            </Button>
          ) : undefined
        }
      />
      <div className="min-h-0 flex-1 p-4 pt-0">
        <div className={selectedSkill ? "bg-card h-full overflow-hidden rounded-xl border shadow-sm" : "h-full"}>
          <SkillDetailPanel />
        </div>
      </div>
      {showUpload && <SkillUploadDialog open={uploadOpen} onOpenChange={setUploadOpen} />}
    </div>
  );
}
