import { useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";

import type { Skill } from "@aibuddy/common";

import { skillCoverMeta } from "@/lib/skill-category";
import { skillCoverUrl, skillDisplayName, skillSummary } from "@/lib/skill-presentation";
import { cn } from "@/lib/utils";

export function SkillCover({ skill, className }: { skill: Skill; className?: string }) {
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const Icon = skillCoverMeta(skill.category?.[0]).icon;
  return (
    <div
      className={cn(
        "bg-muted text-muted-foreground flex aspect-[3/4] w-20 shrink-0 items-center justify-center overflow-hidden rounded-md",
        className,
      )}
    >
      {skill.coverImage && skill.coverImage !== failedUrl ? (
        <img
          src={skillCoverUrl(skill.coverImage)}
          alt=""
          loading="lazy"
          className="size-full object-cover"
          onError={() => setFailedUrl(skill.coverImage ?? null)}
        />
      ) : (
        <Icon className="size-8" />
      )}
    </div>
  );
}

/** Shared by the end-user catalogue and the admin's presentation preview. */
export function SkillListItem({ skill, onOpen, action }: { skill: Skill; onOpen: () => void; action?: ReactNode }) {
  const { t, i18n } = useTranslation("toolkit");
  const date =
    skill.updatedAt && Number.isFinite(Date.parse(skill.updatedAt))
      ? new Date(skill.updatedAt).toLocaleDateString(i18n.language)
      : null;
  return (
    <div className="hover:bg-muted/50 flex flex-wrap items-center gap-4 rounded-xl p-4 transition-colors sm:flex-nowrap sm:gap-6">
      <button type="button" onClick={onOpen} className="flex min-w-0 flex-1 items-center gap-4 text-left sm:gap-6">
        <SkillCover skill={skill} />
        <div className="min-w-0 flex-1">
          <h3 className="text-base font-semibold break-words">{skillDisplayName(skill, i18n.language)}</h3>
          <p className="text-muted-foreground mt-1 line-clamp-2 text-sm leading-relaxed break-words">
            {skillSummary(skill, i18n.language)}
          </p>
          <div className="text-muted-foreground mt-4 flex flex-wrap gap-x-3 gap-y-1 text-xs">
            <span>{skill.publisher || t(skill.source === "user" ? "skills.sourceMine" : "skills.sourceSystem")}</span>
            {date && <span>{t("skills.catalog.updated", { date })}</span>}
          </div>
        </div>
      </button>
      {action && <div className="ml-auto shrink-0">{action}</div>}
    </div>
  );
}
