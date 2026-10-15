import { useMemo, useState } from "react";
import { ArrowLeft, ChevronDown, CloudUpload, Plus, Search } from "lucide-react";
import { useTranslation } from "react-i18next";

import type { SkillSource } from "@aibuddy/common";

import { cn } from "@/lib/utils";
import { NavPanelHeader } from "@/components/layout/nav-panel-header";
import { PageBreadcrumb } from "@/components/layout/page-breadcrumb";
import { SkillGallery } from "@/components/skill-gallery";
import { SkillListItem } from "@/components/skill-gallery/skill-list-item";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Skeleton } from "@/components/ui/skeleton";
import { useSkillList } from "@/hooks/queries/use-skill";

import { PersonalSkillCard } from "./components/personal-skill-card";
import { SkillDetailDialog } from "./components/skill-detail-dialog";
import { SkillMembershipButton } from "./components/skill-membership-button";
import { SkillUploadDialog } from "./components/skill-upload-dialog";
import { useSkillStore } from "./store/skill-store";

export function SkillsPage() {
  const { t } = useTranslation("toolkit");
  const { t: ts } = useTranslation("settings");
  const { data, isLoading, error, refetch } = useSkillList();
  const [exploring, setExploring] = useState(false);
  const [source, setSource] = useState<SkillSource | "all">("all");
  const [query, setQuery] = useState("");
  const uploadOpen = useSkillStore((s) => s.uploadOpen);
  const setUploadOpen = useSkillStore((s) => s.setUploadOpen);
  const selectSkill = useSkillStore((s) => s.selectSkill);

  const skills = useMemo(() => [...(data?.system ?? []), ...(data?.user ?? [])], [data]);
  const visible = useMemo(() => {
    const search = query.trim().toLowerCase();
    return skills.filter(
      (skill) =>
        (source === "all" || skill.source === source) &&
        (!search ||
          [
            skill.name,
            skill.displayName,
            skill.displayNameZh,
            skill.summary,
            skill.summaryZh,
            skill.description,
            skill.descriptionZh,
          ].some((value) => value?.toLowerCase().includes(search))),
    );
  }, [source, skills, query]);

  return (
    <div className="flex flex-1 flex-col overflow-hidden">
      <NavPanelHeader
        left={
          <PageBreadcrumb
            items={[{ label: ts("sidebar.title", "Settings"), href: "/settings" }, { label: ts("sidebar.skills") }]}
          />
        }
      />
      <ScrollArea className="min-h-0 flex-1">
        <div className="mx-auto max-w-6xl px-4 py-6 sm:px-6">
          <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
            {exploring ? (
              <Button variant="ghost" size="sm" className="rounded-sm" onClick={() => setExploring(false)}>
                <ArrowLeft className="size-4" />
                {t("skills.catalog.mine")}
              </Button>
            ) : (
              <div className="relative w-full sm:w-72">
                <Search className="text-muted-foreground pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2" />
                <Input
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  placeholder={t("skills.search")}
                  aria-label={t("skills.search")}
                  className="rounded-sm pl-9"
                />
              </div>
            )}
            <div className="ml-auto flex items-center gap-2">
              {!exploring && (
                <Button variant="outline" className="rounded-sm" onClick={() => setExploring(true)}>
                  {t("skills.personal.explore")}
                </Button>
              )}
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="outline" className="rounded-sm">
                    <Plus className="size-4" />
                    {t("skills.catalog.add")}
                    <ChevronDown className="text-muted-foreground size-4" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuItem onSelect={() => setUploadOpen(true)}>
                    <CloudUpload className="size-4" />
                    {t("skills.upload.action")}
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
          </div>
          {error && !data ? (
            <div role="alert" className="py-12 text-center">
              <p>{t("skills.catalog.loadFailed")}</p>
              <Button variant="outline" className="mt-3" onClick={() => void refetch()}>
                {t("skills.catalog.retry")}
              </Button>
            </div>
          ) : exploring ? (
            <SkillGallery
              skills={skills}
              isLoading={isLoading}
              renderItem={(skill) => (
                <SkillListItem
                  key={`${skill.source}:${skill.name}`}
                  skill={skill}
                  onOpen={() => selectSkill(skill.name, skill.source)}
                  action={<SkillMembershipButton skill={skill} />}
                />
              )}
            />
          ) : (
            <>
              <div className="mb-5 flex flex-wrap gap-1" role="group" aria-label={t("skills.personal.sourceFilter")}>
                {(["all", "user", "system", "marketplace"] as const).map((value) => (
                  <button
                    key={value}
                    type="button"
                    aria-pressed={source === value}
                    onClick={() => setSource(value)}
                    className={cn(
                      "focus-visible:outline-ring cursor-pointer rounded-sm px-4 py-2 text-sm transition-colors duration-150 focus-visible:outline-2 motion-reduce:transition-none",
                      source === value
                        ? "bg-muted text-foreground font-medium"
                        : "text-muted-foreground hover:bg-muted/60 hover:text-foreground",
                    )}
                  >
                    {t(`skills.personal.sources.${value}`)}
                  </button>
                ))}
              </div>
              {isLoading ? (
                <div className="grid gap-4 md:grid-cols-2">
                  {Array.from({ length: 6 }, (_, index) => (
                    <Skeleton key={index} className="h-52 rounded-xl" />
                  ))}
                </div>
              ) : visible.length === 0 ? (
                <p className="text-muted-foreground py-16 text-center text-sm">{t("skills.noResults")}</p>
              ) : (
                <div className="grid gap-4 md:grid-cols-2">
                  {visible.map((skill) => (
                    <PersonalSkillCard
                      key={`${skill.source}:${skill.name}`}
                      skill={skill}
                      onOpen={() => selectSkill(skill.name, skill.source)}
                    />
                  ))}
                </div>
              )}
            </>
          )}
        </div>
      </ScrollArea>
      <SkillDetailDialog />
      <SkillUploadDialog open={uploadOpen} onOpenChange={setUploadOpen} />
    </div>
  );
}
