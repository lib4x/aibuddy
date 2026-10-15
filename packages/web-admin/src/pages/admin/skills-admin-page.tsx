import { useMemo, useState } from "react";
import type { ColumnDef } from "@tanstack/react-table";
import { ArrowLeftRight, CloudUpload, EllipsisVertical, Pencil, RefreshCw, Trash2 } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Link, useSearchParams } from "react-router-dom";

import type { AdminSystemSkill } from "@aibuddy/common";
import { SKILL_CATEGORIES } from "@aibuddy/common";
import { NavPanelHeader } from "@aibuddy/app/components/layout/nav-panel-header";
import { PageBreadcrumb } from "@aibuddy/app/components/layout/page-breadcrumb";
import { SkillCover } from "@aibuddy/app/components/skill-gallery/skill-list-item";
import { DataTable } from "@aibuddy/app/components/table";
import { Button } from "@aibuddy/app/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@aibuddy/app/components/ui/dropdown-menu";
import { SegmentedControl, type SegmentedControlOption } from "@aibuddy/app/components/ui/segmented-control";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@aibuddy/app/components/ui/select";
import { Switch } from "@aibuddy/app/components/ui/switch";
import { useIsMobile } from "@aibuddy/app/hooks/use-mobile";
import { humanizeSkillName } from "@aibuddy/app/lib/skill-category";
import { skillDisplayName, skillSummary } from "@aibuddy/app/lib/skill-presentation";
import { cn } from "@aibuddy/app/lib/utils";
import { FilterBar, FilterBarLabel, FilterBarSearch } from "@aibuddy/web-admin/components/filter-bar";
import {
  useAdminSkillSyncStatus,
  useAdminSystemSkills,
  useAdminToggleSystemSkill,
} from "@aibuddy/web-admin/hooks/use-admin";

import { driftCount, SkillDeleteDialog } from "./skill-admin-shared";
import { SkillImportDialog } from "./skill-import-dialog";
import { SkillMaintenanceDialog } from "./skill-maintenance-dialog";

// ============================================================================
// Page — governance console with an inline import dialog.
// ============================================================================

/**
 * Admin system-skill console — the list route (`/admin/skills`).
 * Filters and aligned metadata keep the library easy to scan.
 * Import opens over the table, preserving filters and pagination.
 * Maintenance dialogs preserve the table; details use a dedicated route.
 */
export function SkillsAdminPage() {
  const { t } = useTranslation("admin");
  const [params, setParams] = useSearchParams();
  const [maintenance, setMaintenance] = useState<"sync" | "refresh" | null>(() =>
    params.get("maintenance") === "sync" ? "sync" : null,
  );
  const closeMaintenance = () => {
    setMaintenance(null);
    if (params.has("maintenance")) {
      const next = new URLSearchParams(params);
      next.delete("maintenance");
      setParams(next, { replace: true });
    }
  };
  const [importTarget, setImportTarget] = useState<{ replaceName: string | null } | null>(() =>
    params.has("import") ? { replaceName: params.get("replace") } : null,
  );
  const closeImport = () => {
    setImportTarget(null);
    if (params.has("import")) {
      const next = new URLSearchParams(params);
      next.delete("import");
      next.delete("replace");
      setParams(next, { replace: true });
    }
  };
  const { data, isLoading, error } = useAdminSystemSkills();
  const sync = useAdminSkillSyncStatus();

  const [confirmDeleteName, setConfirmDeleteName] = useState<string | null>(null);

  const skills = (data ?? []) as AdminSystemSkill[];
  const errorMessage =
    error instanceof Error ? error.message : error ? t("skills.empty", "No system skills yet") : null;

  // Orphans (DB row, no storage) are kept out of the list — a row that only
  // 404s on open is noise. They (and the rest of the drift) live in the sync dialog.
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
              onClick={() => setMaintenance("refresh")}
              title={t("skills.refresh.tooltip", "Refresh metadata cache")}
            >
              <RefreshCw className="size-3.5" />
              {t("skills.refresh.action", "Refresh")}
            </Button>
            <Button variant="ghost" size="sm" className="h-8" onClick={() => setMaintenance("sync")}>
              <ArrowLeftRight className="size-3.5" />
              {t("skills.sync.title", "Sync")}
              {driftN > 0 && (
                <span className="text-2xs ml-0.5 inline-flex min-w-4 items-center justify-center rounded-full bg-amber-500/15 px-1 font-semibold text-amber-500 tabular-nums">
                  {driftN}
                </span>
              )}
            </Button>
            <Button variant="outline" size="sm" className="h-8" onClick={() => setImportTarget({ replaceName: null })}>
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
          onRequestDelete={setConfirmDeleteName}
          onUploadNewVersion={(name) => setImportTarget({ replaceName: name })}
        />
      )}

      {maintenance && <SkillMaintenanceDialog mode={maintenance} onClose={closeMaintenance} />}
      <SkillImportDialog
        open={importTarget !== null}
        replaceName={importTarget?.replaceName}
        onOpenChange={(open) => !open && closeImport()}
      />
      <SkillDeleteDialog
        name={confirmDeleteName}
        onOpenChange={(open) => !open && setConfirmDeleteName(null)}
        onDeleted={() => setConfirmDeleteName(null)}
      />
    </div>
  );
}

// ============================================================================
// Console — shared admin DataTable with skill-specific filters and cells
// ============================================================================

type StatusFilter = "all" | "published" | "unpublished";

function SkillConsole({
  skills,
  isLoading,
  onRequestDelete,
  onUploadNewVersion,
}: {
  skills: AdminSystemSkill[];
  isLoading: boolean;
  onRequestDelete: (name: string) => void;
  onUploadNewVersion: (name: string) => void;
}) {
  const { t, i18n } = useTranslation("admin");
  const { t: tk } = useTranslation("toolkit");
  const isMobile = useIsMobile();
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState<StatusFilter>("all");
  const [category, setCategory] = useState("all");
  const total = skills.length;
  const published = skills.filter((s) => s.enabled).length;
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return skills
      .filter((s) => {
        const matchStatus = status === "all" || (status === "published" ? s.enabled : !s.enabled);
        const matchQuery =
          !q ||
          [
            s.name,
            humanizeSkillName(s.name),
            s.displayName ?? "",
            s.displayNameZh ?? "",
            s.summary ?? "",
            s.summaryZh ?? "",
            s.description,
            s.descriptionZh ?? "",
          ].some((text) => text.toLowerCase().includes(q));
        return matchStatus && matchQuery && (category === "all" || s.category?.some((c) => c === category));
      })
      .sort(
        (a, b) => (Date.parse(b.uploadedAt) || 0) - (Date.parse(a.uploadedAt) || 0) || a.name.localeCompare(b.name),
      );
  }, [skills, query, status, category]);

  const columns = useMemo<ColumnDef<AdminSystemSkill>[]>(
    () => [
      {
        accessorKey: "name",
        header: t("skills.list.skill"),
        // ColGroup treats zero as auto; otherwise TanStack supplies 150px and
        // the browser distributes surplus width across every fixed column.
        size: 0,
        cell: ({ row }) => <SkillIdentity skill={row.original} />,
      },
      {
        accessorKey: "uploadedAt",
        header: t("skills.list.upload"),
        size: 128,
        sortingFn: (a, b) => (Date.parse(a.original.uploadedAt) || 0) - (Date.parse(b.original.uploadedAt) || 0),
        cell: ({ row }) => {
          const skill = row.original;
          const uploader = skill.uploaderName ?? t("skills.uploadedBy.system");
          const rel = relativeTimeKey(skill.uploadedAt);
          const when = rel
            ? t(rel.key, rel.fallback, rel.params)
            : new Date(skill.uploadedAt).toLocaleDateString(i18n.language);
          return (
            <div className="text-xs">
              <p className="truncate" title={uploader}>
                {uploader}
              </p>
              <p className="text-muted-foreground mt-1" title={skill.uploadedAt}>
                {when}
              </p>
            </div>
          );
        },
      },
      {
        accessorKey: "enabled",
        header: t("skills.list.status"),
        size: isMobile ? 56 : 112,
        enableSorting: false,
        cell: ({ row }) => <SkillPublishCell skill={row.original} />,
      },
      {
        id: "actions",
        size: 52,
        enableSorting: false,
        header: () => null,
        cell: ({ row }) => (
          <SkillActions
            skill={row.original}
            onRequestDelete={onRequestDelete}
            onUploadNewVersion={onUploadNewVersion}
          />
        ),
      },
    ],
    [t, tk, i18n.language, isMobile, onRequestDelete, onUploadNewVersion],
  );

  const statusOptions: SegmentedControlOption<StatusFilter>[] = [
    { value: "all", label: t("skills.filter.all"), badge: total },
    { value: "published", label: t("skills.filter.published"), badge: published },
    { value: "unpublished", label: t("skills.filter.unpublished"), badge: total - published },
  ];

  return (
    <div className="mx-auto flex min-h-0 w-full max-w-7xl flex-1 flex-col px-4 pt-0 pb-2">
      <DataTable<AdminSystemSkill>
        columns={columns}
        data={filtered}
        storageKey="admin-skills-1"
        loading={isLoading}
        hiddenDataColumns={isMobile ? ["uploadedAt"] : []}
        getRowClassName={() => "[&>td]:border-b-0"}
        renderToolbar={(table) => (
          <FilterBar className="border-0 px-0 pt-3 pb-0">
            <SegmentedControl
              value={status}
              onChange={(value) => {
                setStatus(value);
                table.setPageIndex(0);
              }}
              options={statusOptions}
            />
            <Select
              value={category}
              onValueChange={(value) => {
                setCategory(value);
                table.setPageIndex(0);
              }}
            >
              <SelectTrigger className="h-8 w-36 text-xs" aria-label={t("skills.list.category")}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent className="w-36">
                <SelectItem value="all">{t("skills.list.allCategories")}</SelectItem>
                {SKILL_CATEGORIES.map((c) => (
                  <SelectItem key={c} value={c}>
                    {tk(`skills.categories.${c}`)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {!isLoading && filtered.length !== total && (
              <FilterBarLabel>{t("skills.list.results", { shown: filtered.length, total })}</FilterBarLabel>
            )}
            <FilterBarSearch
              value={query}
              onChange={(value) => {
                setQuery(value);
                table.setPageIndex(0);
              }}
              placeholder={t("skills.list.search")}
              className="w-full max-w-none sm:ml-auto sm:w-64"
            />
          </FilterBar>
        )}
        renderEmpty={() => (
          <p className="text-muted-foreground py-16 text-center text-sm">
            {total === 0 ? t("skills.empty") : t("skills.noResults")}
          </p>
        )}
      />
    </div>
  );
}

function SkillIdentity({ skill }: { skill: AdminSystemSkill }) {
  const { t, i18n } = useTranslation("admin");
  const { t: tk } = useTranslation("toolkit");
  const description = skillSummary(skill, i18n.language);
  return (
    <div className="flex min-w-0 items-center gap-3 py-2 sm:gap-4">
      <Link
        to={`/admin/skills/${encodeURIComponent(skill.name)}`}
        aria-label={skillDisplayName(skill, i18n.language)}
        className="focus-visible:ring-ring shrink-0 rounded-md outline-none focus-visible:ring-2"
      >
        <SkillCover skill={skill} className="w-12 sm:w-18" />
      </Link>
      <div className="min-w-0 flex-1 whitespace-normal">
        <Link
          to={`/admin/skills/${encodeURIComponent(skill.name)}`}
          title={skill.name}
          className="text-sm leading-6 font-semibold break-words hover:underline focus-visible:underline sm:text-base"
        >
          {skillDisplayName(skill, i18n.language)}
        </Link>
        <p
          className="text-muted-foreground mt-1 line-clamp-2 text-xs leading-relaxed break-words sm:text-sm"
          title={description}
        >
          {description || t("skills.list.noDescription")}
        </p>
        {(skill.version || !!skill.category?.length) && (
          <div className="text-muted-foreground mt-2 flex flex-wrap items-center gap-1.5 text-xs">
            {skill.version && (
              <span className="font-mono" title={t("skills.list.version")}>
                v{skill.version}
              </span>
            )}
            {skill.category?.map((category) => (
              <span key={category} className="bg-muted rounded-sm px-1.5 py-0.5">
                {tk(`skills.categories.${category}`)}
              </span>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

function SkillPublishCell({ skill }: { skill: AdminSystemSkill }) {
  const { t } = useTranslation("admin");
  const toggle = useAdminToggleSystemSkill();
  const enabled = toggle.isPending && toggle.variables?.name === skill.name ? toggle.variables.enabled : skill.enabled;
  return (
    <div className="flex items-center gap-2">
      <span
        className={cn(
          "hidden text-xs md:inline",
          enabled ? "text-emerald-600 dark:text-emerald-500" : "text-muted-foreground",
        )}
      >
        {toggle.isPending ? t("skills.maintenance.saving") : enabled ? t("skills.published") : t("skills.unpublished")}
      </span>
      <Switch
        checked={enabled}
        onCheckedChange={(enabled) => toggle.mutate({ name: skill.name, enabled })}
        disabled={toggle.isPending}
        aria-busy={toggle.isPending}
        className={toggle.isPending ? "disabled:opacity-100" : undefined}
        aria-label={t("skills.list.toggle", { name: humanizeSkillName(skill.name) })}
      />
    </div>
  );
}

function SkillActions({
  skill,
  onRequestDelete,
  onUploadNewVersion,
}: {
  skill: AdminSystemSkill;
  onRequestDelete: (name: string) => void;
  onUploadNewVersion: (name: string) => void;
}) {
  const { t } = useTranslation("admin");
  return (
    <div className="flex items-center justify-end gap-1">
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            variant="ghost"
            size="icon-sm"
            className="text-muted-foreground rounded-sm"
            aria-label={t("skills.list.actions", { name: humanizeSkillName(skill.name) })}
          >
            <EllipsisVertical className="size-4" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem asChild>
            <Link to={`/admin/skills/${encodeURIComponent(skill.name)}`}>
              <Pencil className="size-3.5" />
              {t("skills.manage.action")}
            </Link>
          </DropdownMenuItem>
          <DropdownMenuItem onClick={() => onUploadNewVersion(skill.name)}>
            <CloudUpload className="size-3.5" />
            {t("skills.newVersion")}
          </DropdownMenuItem>
          <DropdownMenuItem variant="destructive" onClick={() => onRequestDelete(skill.name)}>
            <Trash2 className="size-3.5" />
            {t("skills.delete.action")}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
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
