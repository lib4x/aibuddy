import { useMemo } from "react";
import { CloudUpload } from "lucide-react";
import { useTranslation } from "react-i18next";

import type { Skill } from "@aibuddy/common";

import { NavPanelHeader } from "@/components/layout/nav-panel-header";
import { PageBreadcrumb } from "@/components/layout/page-breadcrumb";
import { SkillCard, SkillGallery } from "@/components/skill-gallery";
import { Button } from "@/components/ui/button";
import { ScrollArea } from "@/components/ui/scroll-area";
import { useSkillList } from "@/hooks/queries/use-skill";

import { SkillDetailDialog } from "./components/skill-detail-dialog";
import { SkillUploadDialog } from "./components/skill-upload-dialog";
import { useSkillStore } from "./store/skill-store";

/**
 * Skills library — the end-user gallery. Shows system + own skills in one
 * grid ({@link SkillGallery}); a card opens the detail modal. Admin's system-
 * skill manager reuses the same gallery shell with a different data source.
 */
export function SkillsPage() {
  const { t } = useTranslation("toolkit");
  const { t: ts } = useTranslation("settings");
  const { data, isLoading } = useSkillList();
  const uploadOpen = useSkillStore((s) => s.uploadOpen);
  const setUploadOpen = useSkillStore((s) => s.setUploadOpen);
  const selectSkill = useSkillStore((s) => s.selectSkill);

  const skills = useMemo<Skill[]>(() => [...(data?.system ?? []), ...(data?.user ?? [])], [data]);

  return (
    <div className="flex flex-1 flex-col overflow-hidden">
      <NavPanelHeader
        left={
          <PageBreadcrumb
            items={[{ label: ts("sidebar.title", "Settings"), href: "/settings" }, { label: ts("sidebar.skills") }]}
          />
        }
        right={
          <Button size="sm" variant="outline" onClick={() => setUploadOpen(true)}>
            <CloudUpload className="size-3.5" />
            {t("skills.upload.action")}
          </Button>
        }
      />

      <ScrollArea className="min-h-0 flex-1">
        <div className="mx-auto max-w-6xl px-6 py-6">
          <SkillGallery
            skills={skills}
            isLoading={isLoading}
            renderCard={(skill) => (
              <SkillCard
                key={`${skill.source}:${skill.name}`}
                skill={skill}
                onOpen={() => selectSkill(skill.name, skill.source)}
              />
            )}
          />
        </div>
      </ScrollArea>

      <SkillDetailDialog />
      <SkillUploadDialog open={uploadOpen} onOpenChange={setUploadOpen} />
    </div>
  );
}
