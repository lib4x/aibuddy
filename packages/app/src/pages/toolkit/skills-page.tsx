import { CloudUpload, FileText } from "lucide-react";
import { useTranslation } from "react-i18next";

import { cn } from "@/lib/utils";
import { NavPanelHeader } from "@/components/layout/nav-panel-header";
import { PageBreadcrumb } from "@/components/layout/page-breadcrumb";
import { Button } from "@/components/ui/button";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Skeleton } from "@/components/ui/skeleton";
import { usePlatform } from "@/context/platform-context";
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
  const platform = usePlatform();
  const uploadOpen = useSkillStore((s) => s.uploadOpen);
  const setUploadOpen = useSkillStore((s) => s.setUploadOpen);

  // Upload is web-only for v1 — desktop's IPC + file-pick UX is a follow-up.
  const showUpload = platform === "web";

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
      <div className="min-h-0 flex-1 px-5 pb-4">
        <div className="bg-card flex h-full overflow-hidden rounded-xl border shadow-sm">
          <div className="flex w-64 shrink-0 flex-col border-r">
            <SkillList />
          </div>
          <div className="min-w-0 flex-1">
            <SkillDetailPanel />
          </div>
        </div>
      </div>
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

  // Flat list, user then system.
  const skills = [...(data?.user ?? []), ...(data?.system ?? [])];
  if (skills.length === 0) {
    return (
      <div className="flex h-40 flex-col items-center justify-center px-3 text-center">
        <p className="text-muted-foreground text-xs">{t("skills.noCustomSkills")}</p>
      </div>
    );
  }

  return (
    <ScrollArea className="min-h-0 flex-1">
      <div className="space-y-0.5 p-2">
        {skills.map((skill) => {
          const isActive = selectedSkill?.name === skill.name && selectedSkill?.source === skill.source;
          return (
            <button
              key={`${skill.source}:${skill.name}`}
              type="button"
              onClick={() => selectSkill(skill.name, skill.source)}
              className={cn(
                "flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm transition-colors",
                isActive ? "bg-accent text-accent-foreground" : "hover:bg-accent/50",
              )}
            >
              <FileText className="text-muted-foreground size-4 shrink-0" />
              <span className="min-w-0 flex-1 truncate">{skill.name}</span>
              <StatusDot on={skill.enabled} />
            </button>
          );
        })}
      </div>
    </ScrollArea>
  );
}
