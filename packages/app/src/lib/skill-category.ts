import {
  BarChart3,
  Clapperboard,
  Code2,
  FileText,
  PenTool,
  Sparkles,
  Target,
  Zap,
  type LucideIcon,
} from "lucide-react";

import type { SkillCategory } from "@aibuddy/common";

/**
 * Presentational theming for a skill category — drives the procedural cover
 * (gradient + icon watermark), the category eyebrow tint, and the chip dot.
 *
 * Colors live as literal Tailwind class strings (not arbitrary values) so JIT
 * picks them up; category color is decorative/categorical, so palette classes
 * are intentional here rather than semantic tokens.
 */
export interface SkillCategoryMeta {
  icon: LucideIcon;
  /** Full-bleed cover gradient (`bg-gradient-to-br` stops). */
  cover: string;
  /** Icon-watermark + eyebrow text tint. */
  tint: string;
  /** Category-chip dot fill. */
  dot: string;
}

export const SKILL_CATEGORY_META: Record<SkillCategory, SkillCategoryMeta> = {
  programming: {
    icon: Code2,
    cover: "from-teal-800 via-teal-950 to-neutral-950",
    tint: "text-teal-300",
    dot: "bg-teal-400",
  },
  data: { icon: BarChart3, cover: "from-sky-800 via-sky-950 to-neutral-950", tint: "text-sky-300", dot: "bg-sky-400" },
  automation: {
    icon: Zap,
    cover: "from-violet-800 via-violet-950 to-neutral-950",
    tint: "text-violet-300",
    dot: "bg-violet-400",
  },
  business: {
    icon: Target,
    cover: "from-amber-700 via-amber-950 to-neutral-950",
    tint: "text-amber-300",
    dot: "bg-amber-400",
  },
  design: {
    icon: PenTool,
    cover: "from-rose-800 via-rose-950 to-neutral-950",
    tint: "text-rose-300",
    dot: "bg-rose-400",
  },
  media: {
    icon: Clapperboard,
    cover: "from-orange-700 via-orange-950 to-neutral-950",
    tint: "text-orange-300",
    dot: "bg-orange-400",
  },
  content: {
    icon: FileText,
    cover: "from-emerald-800 via-emerald-950 to-neutral-950",
    tint: "text-emerald-300",
    dot: "bg-emerald-400",
  },
};

/** Neutral theming for skills that declare no category. */
export const SKILL_CATEGORY_FALLBACK: SkillCategoryMeta = {
  icon: Sparkles,
  cover: "from-neutral-700 via-neutral-900 to-neutral-950",
  tint: "text-neutral-300",
  dot: "bg-neutral-400",
};

/** Resolve theming for a skill's primary (first) category, with a neutral fallback. */
export function skillCoverMeta(category: SkillCategory | undefined): SkillCategoryMeta {
  return category ? SKILL_CATEGORY_META[category] : SKILL_CATEGORY_FALLBACK;
}

/** Slug → display title: `signal-scout` → `Signal Scout`. Skill names are
 *  English identifiers, so the humanized title stays English on both locales
 *  (consistent with the project's English-tool-label rule). */
export function humanizeSkillName(name: string): string {
  return name
    .split(/[-_]+/)
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(" ");
}
