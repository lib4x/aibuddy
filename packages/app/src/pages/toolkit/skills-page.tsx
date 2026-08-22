import { CloudUpload, FileText } from "lucide-react";
import { useTranslation } from "react-i18next";

import { cn } from "@/lib/utils";
import { NavPanelHeader } from "@/components/layout/nav-panel-header";
import { RailGroup, RailItem } from "@/components/layout/nav-rail";
import { PageBreadcrumb } from "@/components/layout/page-breadcrumb";
import { PanelCard } from "@/components/layout/panel-card";
import { Button } from "@/components/ui/button";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Skeleton } from "@/components/ui/skeleton";
import { useSkillList } from "@/hooks/queries/use-skill";

import { SkillDetailPanel } from "./components/skill-detail-panel";
import { SkillUploadDialog } from "./components/skill-upload-dialog";
import { useSkillStore } from "./store/skill-store";

/**
 * Skills settings — self-contained split layout (list left, detail right),
 * mirroring `/admin/skills`. Selection lives in {@link useSkillStore} so the
 * shared {@link SkillDetailPanel} (which reads the store) needs no change; the
 * list column below is what the retired Toolkit drill sidebar used to render.
 */
export function SkillsPage() {
  const { t } = useTranslation("toolkit");
  const { t: ts } = useTranslation("settings");
  const uploadOpen = useSkillStore((s) => s.uploadOpen);
  const setUploadOpen = useSkillStore((s) => s.setUploadOpen);

  // Skill upload is a standard multipart POST to /api/skills/upload, served over
  // the loopback on desktop too (fs skill storage) — so it works on both platforms.
  const showUpload = true;

  return (
    <div className="flex flex-1 flex-col overflow-hidden">
      <NavPanelHeader
        left={
          <PageBreadcrumb
            items={[{ label: ts("sidebar.title", "Settings"), href: "/settings" }, { label: ts("sidebar.skills") }]}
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
      <PanelCard>
        <div className="flex w-60 shrink-0 flex-col border-r">
          <SkillList />
        </div>
        <div className="min-w-0 flex-1">
          <SkillDetailPanel />
        </div>
      </PanelCard>
      {showUpload && <SkillUploadDialog open={uploadOpen} onOpenChange={setUploadOpen} />}
    </div>
  );
}

// ---------------------------------------------------------------------------
// List column
// ---------------------------------------------------------------------------

function StatusDot({ on }: { on: boolean }) {
  return <span className={cn("size-1.5 shrink-0 rounded-full", on ? "bg-green-500" : "bg-muted-foreground/40")} />;
}

function SkillList() {
  const { t } = useTranslation("toolkit");
  const { data, isLoading } = useSkillList();
  const selectedSkill = useSkillStore((s) => s.selectedSkill);
  const selectSkill = useSkillStore((s) => s.selectSkill);

  if (isLoading) {
    return (
      <div className="space-y-1.5 p-3">
        {Array.from({ length: 8 }).map((_, i) => (
          <Skeleton key={i} className="h-7 w-full" />
        ))}
      </div>
    );
  }

  const userSkills = data?.user ?? [];
  const systemSkills = data?.system ?? [];

  const renderRow = (skill: (typeof userSkills)[number]) => {
    const isActive = selectedSkill?.name === skill.name && selectedSkill?.source === skill.source;
    return (
      <RailItem
        key={`${skill.source}:${skill.name}`}
        active={isActive}
        onClick={() => selectSkill(skill.name, skill.source)}
        leading={<FileText className="text-muted-foreground size-4 shrink-0" />}
        trailing={<StatusDot on={skill.enabled} />}
      >
        {skill.name}
      </RailItem>
    );
  };

  return (
    <ScrollArea className="min-h-0 flex-1">
      <div className="flex flex-col gap-4 px-3 py-6">
        {/* Always render the "my skills" group so the section stays discoverable
            (paired with the Upload button) even before the first upload. */}
        <RailGroup label={t("skills.mySkills")}>
          {userSkills.length > 0 ? (
            userSkills.map(renderRow)
          ) : (
            <p className="text-muted-foreground px-2 py-1.5 text-xs">{t("skills.noCustomSkills")}</p>
          )}
        </RailGroup>
        {systemSkills.length > 0 && (
          <RailGroup label={t("skills.systemSkills")}>{systemSkills.map(renderRow)}</RailGroup>
        )}
      </div>
    </ScrollArea>
  );
}
