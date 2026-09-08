import { useState } from "react";
import { ArrowLeftRight, CloudUpload, EllipsisVertical, RefreshCw, Trash2 } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";

import type { AdminSystemSkill } from "@aibuddy/common";
import { NavPanelHeader } from "@aibuddy/app/components/layout/nav-panel-header";
import { PageBreadcrumb } from "@aibuddy/app/components/layout/page-breadcrumb";
import { Button } from "@aibuddy/app/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@aibuddy/app/components/ui/dropdown-menu";
import { SegmentedControl, type SegmentedControlOption } from "@aibuddy/app/components/ui/segmented-control";
import { Skeleton } from "@aibuddy/app/components/ui/skeleton";
import { Switch } from "@aibuddy/app/components/ui/switch";
import { humanizeSkillName, SKILL_CATEGORY_META, skillCoverMeta } from "@aibuddy/app/lib/skill-category";
import { cn } from "@aibuddy/app/lib/utils";
import { FilterBar, FilterBarLabel, FilterBarSearch } from "@aibuddy/web-admin/components/filter-bar";
import {
  useAdminRefreshSystemSkillCache,
  useAdminSkillSyncStatus,
  useAdminSystemSkills,
  useAdminToggleSystemSkill,
} from "@aibuddy/web-admin/hooks/use-admin";

import { driftCount, SkillDeleteDialog } from "./skill-admin-shared";

// ============================================================================
// Page — governance console (list). Detail / import / sync are sibling routes.
// ============================================================================

/**
 * Admin system-skill console — the list route (`/admin/skills`). A stat strip
 * surfaces library health, a toolbar filters, and each row is a governance line.
 * Opening a skill, importing, and reconciling are all separate routes
 * (`/admin/skills/:name`, `/admin/skills/import`, `/admin/skills/sync`) so every
 * maintenance surface is full-screen and deep-linkable — not a modal or swap.
 */
export function SkillsAdminPage() {
  const { t } = useTranslation("admin");
  const navigate = useNavigate();
  const { data, isLoading, error } = useAdminSystemSkills();
  const refresh = useAdminRefreshSystemSkillCache();
  const sync = useAdminSkillSyncStatus();

  const [confirmDeleteName, setConfirmDeleteName] = useState<string | null>(null);

  const skills = (data ?? []) as AdminSystemSkill[];
  const errorMessage =
    error instanceof Error ? error.message : error ? t("skills.empty", "No system skills yet") : null;

  // Orphans (DB row, no storage) are kept out of the list — a row that only
  // 404s on open is noise. They (and the rest of the drift) live in the sync route.
  const present = skills.filter((s) => !s.storageMissing);
  const driftN = sync.data ? driftCount(sync.data) : 0;

  return (
    <div className="flex flex-1 flex-col overflow-hidden">
      <NavPanelHeader
        left={
          <PageBreadcrumb
            items={[
              { label: t("sidebar.title", "Admin"), href: "/admin/users" },
              { label: t("skills.title", "System skills") },
            ]}
          />
        }
        right={
          <div className="flex items-center gap-1">
            <Button
              variant="ghost"
              size="sm"
              className="h-8"
              onClick={() => refresh.mutate()}
              disabled={refresh.isPending}
              title={t("skills.refresh.tooltip", "Refresh metadata cache")}
            >
              <RefreshCw className={cn("size-3.5", refresh.isPending && "animate-spin")} />
              {t("skills.refresh.action", "Refresh")}
            </Button>
            <Button variant="ghost" size="sm" className="h-8" onClick={() => navigate("/admin/skills/sync")}>
              <ArrowLeftRight className="size-3.5" />
              {t("skills.sync.title", "Sync")}
              {driftN > 0 && (
                <span className="text-2xs ml-0.5 inline-flex min-w-4 items-center justify-center rounded-full bg-amber-500/15 px-1 font-semibold text-amber-500 tabular-nums">
                  {driftN}
                </span>
              )}
            </Button>
            <Button variant="outline" size="sm" className="h-8" onClick={() => navigate("/admin/skills/import")}>
              <CloudUpload className="size-3.5" />
              {t("skills.import.action", "Import")}
            </Button>
          </div>
        }
      />

      {errorMessage ? (
        <p className="text-destructive py-16 text-center text-sm">{errorMessage}</p>
      ) : (
        <SkillConsole
          skills={present}
          isLoading={isLoading}
          onOpen={(name) => navigate(`/admin/skills/${name}`)}
          onRequestDelete={setConfirmDeleteName}
          onUploadNewVersion={(name) => navigate(`/admin/skills/import?replace=${encodeURIComponent(name)}`)}
        />
      )}

      <SkillDeleteDialog
        name={confirmDeleteName}
        onOpenChange={(open) => !open && setConfirmDeleteName(null)}
        onDeleted={() => setConfirmDeleteName(null)}
      />
    </div>
  );
}

// ============================================================================
// Console — governance list (FilterBar + rows), matching the admin list pattern
// ============================================================================

type StatusFilter = "all" | "published" | "unpublished";

function SkillConsole({
  skills,
  isLoading,
  onOpen,
  onRequestDelete,
  onUploadNewVersion,
}: {
  skills: AdminSystemSkill[];
  isLoading: boolean;
  onOpen: (name: string) => void;
  onRequestDelete: (name: string) => void;
  onUploadNewVersion: (name: string) => void;
}) {
  const { t } = useTranslation("admin");
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState<StatusFilter>("all");

  const total = skills.length;
  const published = skills.filter((s) => s.enabled).length;

  const q = query.trim().toLowerCase();
  const filtered = skills.filter((s) => {
    const matchStatus = status === "all" || (status === "published" ? s.enabled : !s.enabled);
    const matchQuery =
      !q || s.name.toLowerCase().includes(q) || (s.descriptionZh ?? s.description).toLowerCase().includes(q);
    return matchStatus && matchQuery;
  });

  const statusOptions: SegmentedControlOption<StatusFilter>[] = [
    { value: "all", label: t("skills.filter.all", "All"), badge: total },
    { value: "published", label: t("skills.filter.published", "Published"), badge: published },
    { value: "unpublished", label: t("skills.filter.unpublished", "Unpublished"), badge: total - published },
  ];

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <FilterBar>
        <SegmentedControl value={status} onChange={setStatus} options={statusOptions} />
        {total > 0 && (
          <FilterBarLabel>
            {t("skills.countN", "{{shown}} / {{total}}", { shown: filtered.length, total })}
          </FilterBarLabel>
        )}
        <FilterBarSearch
          value={query}
          onChange={setQuery}
          placeholder={t("skills.search", "Search skills…")}
          className="ml-auto"
        />
      </FilterBar>

      <div className="min-h-0 flex-1 overflow-y-auto">
        {isLoading ? (
          <ListSkeleton />
        ) : filtered.length === 0 ? (
          <p className="text-muted-foreground py-16 text-center text-sm">
            {total === 0 ? t("skills.empty", "No system skills yet") : t("skills.noResults", "No matching skills")}
          </p>
        ) : (
          filtered.map((skill) => (
            <SkillRow
              key={skill.name}
              skill={skill}
              onOpen={() => onOpen(skill.name)}
              onRequestDelete={onRequestDelete}
              onUploadNewVersion={onUploadNewVersion}
            />
          ))
        )}
      </div>
    </div>
  );
}

/** One governance row — thumbnail, identity, provenance, inline publish toggle, quick-actions. */
function SkillRow({
  skill,
  onOpen,
  onRequestDelete,
  onUploadNewVersion,
}: {
  skill: AdminSystemSkill;
  onOpen: () => void;
  onRequestDelete: (name: string) => void;
  onUploadNewVersion: (name: string) => void;
}) {
  const { t } = useTranslation("admin");
  const { t: tk } = useTranslation("toolkit");
  const toggle = useAdminToggleSystemSkill();
  const meta = skillCoverMeta(skill.category?.[0]);
  const Icon = meta.icon;
  const uploader = skill.uploaderName ?? t("skills.uploadedBy.system", "system");
  const rel = relativeTimeKey(skill.uploadedAt);
  const when = rel ? t(rel.key, rel.fallback, rel.params) : new Date(skill.uploadedAt).toLocaleDateString();

  return (
    <div
      role="button"
      tabIndex={0}
      onClick={onOpen}
      onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && (e.preventDefault(), onOpen())}
      className="hover:bg-muted/40 focus-visible:bg-muted/40 flex cursor-pointer items-center gap-3 border-b px-4 py-3 transition-colors outline-none"
    >
      <span className={cn("grid h-9 w-14 shrink-0 place-items-center rounded-md bg-gradient-to-br", meta.cover)}>
        <Icon className={cn("size-4", meta.tint)} />
      </span>

      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <span className={cn("truncate text-sm font-semibold", !skill.enabled && "text-muted-foreground")}>
            {humanizeSkillName(skill.name)}
          </span>
          <span className="text-muted-foreground text-2xs shrink-0 font-mono">{skill.name}</span>
          {skill.version && (
            <span className="text-muted-foreground bg-muted text-2xs shrink-0 rounded border px-1 font-mono">
              v{skill.version}
            </span>
          )}
        </div>
        <div className="text-muted-foreground mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-1">
          {skill.category?.map((c) => (
            <span key={c} className="text-2xs inline-flex items-center gap-1">
              <span className={cn("size-1.5 rounded-full", SKILL_CATEGORY_META[c].dot)} />
              {tk(`skills.categories.${c}`)}
            </span>
          ))}
          <span className="text-2xs truncate">
            {t("skills.uploadedBy.label", "by {{name}} · {{when}}", { name: uploader, when })}
          </span>
        </div>
      </div>

      <div className="flex shrink-0 items-center gap-3" onClick={(e) => e.stopPropagation()}>
        <span
          className={cn(
            "hidden items-center gap-1.5 text-xs font-medium sm:inline-flex",
            skill.enabled ? "text-emerald-600 dark:text-emerald-500" : "text-muted-foreground",
          )}
        >
          <span className={cn("size-1.5 rounded-full", skill.enabled ? "bg-emerald-500" : "bg-muted-foreground/40")} />
          {skill.enabled ? t("skills.published", "Published") : t("skills.unpublished", "Unpublished")}
        </span>
        <Switch
          checked={skill.enabled}
          onCheckedChange={(v) => toggle.mutate({ name: skill.name, enabled: v })}
          disabled={toggle.isPending}
          aria-label={t("skills.toggle.aria", "Toggle published state")}
        />
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="icon-sm" className="text-muted-foreground">
              <EllipsisVertical className="size-4" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onClick={() => onUploadNewVersion(skill.name)}>
              <CloudUpload className="size-3.5" />
              {t("skills.newVersion", "New version")}
            </DropdownMenuItem>
            <DropdownMenuItem variant="destructive" onClick={() => onRequestDelete(skill.name)}>
              <Trash2 className="size-3.5" />
              {t("skills.delete.action", "Delete")}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </div>
  );
}

function ListSkeleton() {
  return (
    <div>
      {Array.from({ length: 6 }).map((_, i) => (
        <div key={i} className="flex items-center gap-3 border-b px-4 py-3">
          <Skeleton className="h-9 w-14 rounded-md" />
          <div className="flex-1 space-y-1.5">
            <Skeleton className="h-4 w-40" />
            <Skeleton className="h-3 w-56" />
          </div>
          <Skeleton className="h-5 w-9 rounded-full" />
        </div>
      ))}
    </div>
  );
}

/**
 * Bucket an ISO timestamp into an i18n key + params for relative display.
 * Returns null past 30 days so the caller falls back to an absolute date.
 */
function relativeTimeKey(iso: string): { key: string; fallback: string; params?: Record<string, unknown> } | null {
  const then = new Date(iso).getTime();
  if (Number.isNaN(then)) return { key: "skills.uploadedBy.unknown", fallback: "—" };
  const diffSec = Math.max(0, Math.floor((Date.now() - then) / 1000));
  if (diffSec < 60) return { key: "skills.uploadedBy.justNow", fallback: "just now" };
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return { key: "skills.uploadedBy.minutes", fallback: "{{n}}m ago", params: { n: diffMin } };
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return { key: "skills.uploadedBy.hours", fallback: "{{n}}h ago", params: { n: diffHr } };
  const diffDay = Math.floor(diffHr / 24);
  if (diffDay < 30) return { key: "skills.uploadedBy.days", fallback: "{{n}}d ago", params: { n: diffDay } };
  return null;
}
