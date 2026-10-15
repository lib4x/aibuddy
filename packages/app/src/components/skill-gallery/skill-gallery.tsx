import { useMemo, useState, type ReactNode } from "react";
import { Search } from "lucide-react";
import { useTranslation } from "react-i18next";

import { SKILL_CATEGORIES, type Skill, type SkillCategory } from "@aibuddy/common";

import { cn } from "@/lib/utils";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";

type CategoryFilter = SkillCategory | "all";

export interface SkillGalleryProps<T extends Skill> {
  skills: T[];
  isLoading: boolean;
  /** Render one card. Receives the full item so callers keep their extra fields. */
  renderItem: (skill: T) => ReactNode;
}

/** Search and category navigation for the user-facing skill catalogue. */
export function SkillGallery<T extends Skill>({ skills, isLoading, renderItem }: SkillGalleryProps<T>) {
  const { t } = useTranslation("toolkit");
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState<CategoryFilter>("all");

  // Only surface tabs for categories that actually have skills (plus "All").
  const presentCategories = useMemo(() => {
    const present = new Set<SkillCategory>();
    for (const s of skills) for (const c of s.category ?? []) present.add(c);
    return SKILL_CATEGORIES.filter((c) => present.has(c));
  }, [skills]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return skills.filter((s) => {
      const okCat = category === "all" || (s.category?.includes(category) ?? false);
      const okQuery =
        !q ||
        [s.displayName, s.displayNameZh, s.summary, s.summaryZh].some((value) => value?.toLowerCase().includes(q)) ||
        s.name.toLowerCase().includes(q) ||
        s.description.toLowerCase().includes(q) ||
        (s.descriptionZh?.toLowerCase().includes(q) ?? false);
      return okCat && okQuery;
    });
  }, [skills, category, query]);

  return (
    <div className="flex flex-col gap-5">
      <div className="relative">
        <Search className="text-muted-foreground pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2" />
        <Input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={t("skills.search")}
          className="pl-9"
          aria-label={t("skills.search")}
        />
      </div>

      <div className="flex flex-wrap gap-1.5">
        <CategoryTab active={category === "all"} onClick={() => setCategory("all")}>
          {t("skills.categories.all")}
        </CategoryTab>
        {presentCategories.map((c) => (
          <CategoryTab key={c} active={category === c} onClick={() => setCategory(c)}>
            {t(`skills.categories.${c}`)}
          </CategoryTab>
        ))}
      </div>

      {isLoading ? (
        <ListSkeleton />
      ) : filtered.length === 0 ? (
        <p className="text-muted-foreground py-16 text-center text-sm">{t("skills.noResults")}</p>
      ) : (
        <div className="flex flex-col gap-2">{filtered.map(renderItem)}</div>
      )}
    </div>
  );
}

function CategoryTab({ active, onClick, children }: { active: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={cn(
        "rounded-full px-3.5 py-1.5 text-sm font-medium transition",
        active ? "bg-muted text-foreground" : "text-muted-foreground hover:bg-muted hover:text-foreground",
      )}
    >
      {children}
    </button>
  );
}

function ListSkeleton() {
  return (
    <div className="flex flex-col gap-2">
      {Array.from({ length: 4 }).map((_, i) => (
        <div key={i} className="flex items-center gap-6 p-4">
          <Skeleton className="h-28 w-20 shrink-0 rounded-md" />
          <div className="flex flex-1 flex-col gap-3">
            <Skeleton className="h-4 w-1/3" />
            <Skeleton className="h-4 w-full" />
            <Skeleton className="mt-3 h-3 w-24" />
          </div>
        </div>
      ))}
    </div>
  );
}
