import type { ReactNode } from "react";
import { TrendingUp } from "lucide-react";
import { useTranslation } from "react-i18next";

import type { Skill, SkillCategory, SkillSource } from "@aibuddy/common";

import { humanizeSkillName, SKILL_CATEGORY_META, skillCoverMeta } from "@/lib/skill-category";
import { cn } from "@/lib/utils";

export interface SkillCardProps {
  skill: Skill;
  onOpen: () => void;
  /** Show the source ("Mine"/"System") chip. Off for admin (all system). */
  showSource?: boolean;
  /** Dim the card — e.g. an unpublished system skill in admin. */
  dimmed?: boolean;
  /** Badge pinned to the cover's top-left (e.g. "Unpublished"). */
  cornerBadge?: ReactNode;
  /** Footer row; overrides the default usage line when provided. */
  footer?: ReactNode;
}

/**
 * Gallery card for one skill — shared by the end-user library and the admin
 * system-skill manager. The cover is a procedural typographic composition
 * themed by the primary category (gradient + icon watermark + title); an
 * author-supplied {@link Skill.coverImage} overrides it in the same frame.
 *
 * What differs per caller (source chip, footer, dim/badge) is passed in; the
 * cover + description + category chips are identical everywhere.
 */
export function SkillCard({ skill, onOpen, showSource = true, dimmed = false, cornerBadge, footer }: SkillCardProps) {
  const { t } = useTranslation("toolkit");
  const primary = skill.category?.[0];
  const meta = skillCoverMeta(primary);
  const Icon = meta.icon;

  const defaultFooter =
    skill.usageCount != null ? (
      <div className="text-muted-foreground flex items-center gap-1.5 border-t pt-2.5 text-xs tabular-nums">
        <TrendingUp className="size-3.5" />
        {t("skills.usageCount", { count: skill.usageCount })}
      </div>
    ) : null;

  return (
    <button
      type="button"
      onClick={onOpen}
      className={cn(
        "card group focus-visible:ring-ring flex flex-col overflow-hidden rounded-xl p-0 text-left transition duration-200 hover:-translate-y-0.5 focus-visible:ring-2 focus-visible:outline-none",
        dimmed && "opacity-55",
      )}
    >
      {skill.coverImage ? (
        <div className="relative aspect-[16/9] overflow-hidden">
          <img src={skill.coverImage} alt="" className="size-full object-cover" />
          {cornerBadge && <div className="absolute top-2.5 left-2.5">{cornerBadge}</div>}
        </div>
      ) : (
        <div
          className={cn(
            "relative flex aspect-[16/9] flex-col justify-end overflow-hidden bg-gradient-to-br p-3.5",
            meta.cover,
          )}
        >
          <Icon
            className={cn("pointer-events-none absolute -top-2 -right-2 size-24 -rotate-6 opacity-10", meta.tint)}
          />
          {cornerBadge && <div className="absolute top-2.5 left-3.5">{cornerBadge}</div>}
          {primary && (
            <span className={cn("text-2xs font-medium tracking-wider uppercase", meta.tint)}>
              {t(`skills.categories.${primary}`)}
            </span>
          )}
          <span className="mt-1 text-base font-semibold text-white">{humanizeSkillName(skill.name)}</span>
        </div>
      )}

      <div className="flex flex-1 flex-col gap-2 p-3.5">
        <p className="text-muted-foreground line-clamp-2 text-sm leading-relaxed">
          {skill.descriptionZh || skill.description}
        </p>

        <div className="mt-auto flex flex-wrap items-center gap-1.5 pt-1">
          {showSource && <SourceChip source={skill.source} />}
          {skill.category?.map((c) => (
            <CategoryChip key={c} category={c} />
          ))}
        </div>

        {footer ?? defaultFooter}
      </div>
    </button>
  );
}

function SourceChip({ source }: { source: SkillSource }) {
  const { t } = useTranslation("toolkit");
  const label = source === "user" ? t("skills.sourceMine") : t("skills.sourceSystem");
  return (
    <span className="bg-muted text-muted-foreground text-2xs inline-flex items-center rounded-full px-2 py-0.5 font-medium">
      {label}
    </span>
  );
}

function CategoryChip({ category }: { category: SkillCategory }) {
  const { t } = useTranslation("toolkit");
  const meta = SKILL_CATEGORY_META[category];
  return (
    <span className="border-border text-muted-foreground text-2xs inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 font-medium">
      <span className={cn("size-1.5 rounded-full", meta.dot)} />
      {t(`skills.categories.${category}`)}
    </span>
  );
}
