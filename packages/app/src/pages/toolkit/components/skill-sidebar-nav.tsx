import { ChevronDown, ChevronRight, FileText, Search } from "lucide-react";
import { useTranslation } from "react-i18next";

import type { Skill } from "@zapvol/common";

import { cn } from "@/lib/utils";
import { Input } from "@/components/ui/input";
import { ScrollArea } from "@/components/ui/scroll-area";
import { SidebarContent } from "@/components/ui/sidebar";
import { Skeleton } from "@/components/ui/skeleton";
import { usePlatform } from "@/context/platform-context";
import { useSkillList } from "@/hooks/queries/use-skill";

import { useSkillStore } from "../store/skill-store";

// ============================================================================
// Skill nav item
// ============================================================================

function SkillNavItem({ skill }: { skill: Skill }) {
  const { selectedSkill, selectSkill } = useSkillStore();
  const isSelected = selectedSkill?.name === skill.name && selectedSkill?.source === skill.source;

  return (
    <button
      className={cn(
        "flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm transition-colors",
        isSelected ? "bg-accent text-accent-foreground" : "hover:bg-accent/50",
      )}
      onClick={() => selectSkill(skill.name, skill.source)}
    >
      <span className="min-w-0 flex-1 truncate">{skill.name}</span>
      {!skill.enabled && (
        <span className="text-muted-foreground text-[10px] tracking-wide uppercase opacity-70">off</span>
      )}
    </button>
  );
}

// ============================================================================
// Empty state for user skills — actionable CTA when web (upload available)
// ============================================================================

function EmptyUserSkills() {
  const { t } = useTranslation("toolkit");
  const platform = usePlatform();
  const setUploadOpen = useSkillStore((s) => s.setUploadOpen);

  if (platform !== "web") {
    return <p className="text-muted-foreground px-2 py-2 text-xs">{t("skills.noCustomSkills")}</p>;
  }

  return (
    <button
      type="button"
      onClick={() => setUploadOpen(true)}
      className="text-muted-foreground hover:text-foreground hover:bg-accent/30 flex w-full items-center gap-1.5 rounded-md px-2 py-1.5 text-left text-xs transition-colors"
    >
      <FileText className="size-3.5" />
      <span>{t("skills.uploadCta")}</span>
    </button>
  );
}

// ============================================================================
// Collapsible group
// ============================================================================

function CollapsibleGroup({
  title,
  expanded,
  onToggle,
  children,
  count,
}: {
  title: string;
  expanded: boolean;
  onToggle: () => void;
  children: React.ReactNode;
  count?: number;
}) {
  return (
    <div>
      <button
        className="text-muted-foreground hover:text-foreground flex w-full items-center gap-1 px-2 py-1.5 text-xs font-medium tracking-wide uppercase"
        onClick={onToggle}
      >
        {expanded ? <ChevronDown className="size-4 shrink-0" /> : <ChevronRight className="size-4 shrink-0" />}
        <span>{title}</span>
        {count !== undefined && <span className="ml-auto text-[10px] opacity-60">{count}</span>}
      </button>
      {expanded && <div className="mt-0.5 pl-4">{children}</div>}
    </div>
  );
}

// ============================================================================
// Sidebar content (reused by ToolkitSidebar)
// ============================================================================

export function SkillSidebarContent() {
  const { t } = useTranslation("toolkit");
  const { data, isLoading } = useSkillList();
  const { expandedGroups, toggleGroup } = useSkillStore();

  const systemSkills = data?.system ?? [];
  const userSkills = data?.user ?? [];

  return (
    <div className="flex h-full flex-col overflow-hidden">
      <div className="px-3 pb-2">
        <div className="relative">
          <Search className="text-muted-foreground absolute top-1/2 left-2.5 size-4 -translate-y-1/2" />
          <Input placeholder={t("skills.search")} className="h-8 pl-8 text-sm" />
        </div>
      </div>

      <SidebarContent>
        {isLoading ? (
          <div className="space-y-1.5 p-2">
            {Array.from({ length: 8 }).map((_, i) => (
              <Skeleton key={i} className="h-7 w-full" />
            ))}
          </div>
        ) : (
          <ScrollArea className="h-full">
            <div className="space-y-1 p-2">
              <CollapsibleGroup
                title={t("skills.mySkills")}
                expanded={expandedGroups.mySkills}
                onToggle={() => toggleGroup("mySkills")}
                count={userSkills.length}
              >
                {userSkills.length === 0 ? (
                  <EmptyUserSkills />
                ) : (
                  userSkills.map((skill) => <SkillNavItem key={skill.name} skill={skill} />)
                )}
              </CollapsibleGroup>

              <CollapsibleGroup
                title={t("skills.systemSkills")}
                expanded={expandedGroups.system}
                onToggle={() => toggleGroup("system")}
                count={systemSkills.length}
              >
                {systemSkills.map((skill) => (
                  <SkillNavItem key={skill.name} skill={skill} />
                ))}
              </CollapsibleGroup>
            </div>
          </ScrollArea>
        )}
      </SidebarContent>
    </div>
  );
}
