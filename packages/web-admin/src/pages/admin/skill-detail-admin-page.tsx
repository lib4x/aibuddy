import { useEffect, useRef, useState, type ReactNode } from "react";
import { CloudUpload, ImagePlus, Loader2, Plus, Trash2, X } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";

import type { SkillCategory, SkillDetail } from "@aibuddy/common";
import { SKILL_CATEGORIES } from "@aibuddy/common";
import { NavPanelHeader } from "@aibuddy/app/components/layout/nav-panel-header";
import { PageBreadcrumb } from "@aibuddy/app/components/layout/page-breadcrumb";
import {
  DetailSkeleton,
  FileContentView,
  FileTree,
  SkillMdView,
  ViewModeToggle,
  type SkillViewMode,
} from "@aibuddy/app/components/skill-viewer";
import { Button } from "@aibuddy/app/components/ui/button";
import { Input } from "@aibuddy/app/components/ui/input";
import { SegmentedControl } from "@aibuddy/app/components/ui/segmented-control";
import { Switch } from "@aibuddy/app/components/ui/switch";
import { humanizeSkillName, SKILL_CATEGORY_META, skillCoverMeta } from "@aibuddy/app/lib/skill-category";
import { cn } from "@aibuddy/app/lib/utils";
import { FilterBar } from "@aibuddy/web-admin/components/filter-bar";
import {
  useAdminSystemSkillDetail,
  useAdminSystemSkillFile,
  useAdminToggleSystemSkill,
  useRemoveSkillCover,
  useSetSkillCover,
  useUpdateSkillMeta,
} from "@aibuddy/web-admin/hooks/use-admin";

import { SkillDeleteDialog } from "./skill-admin-shared";

/**
 * Admin system-skill detail — a dedicated full-screen route (`/admin/skills/:name`),
 * not a modal or in-list swap. Governance actions (publish / new version / delete)
 * live in the header's `right` slot; a `FilterBar` + `SegmentedControl` switches
 * tabs (Overview edits cover + metadata, Files browses the package) — the same
 * switcher the skills list + `access-page` use, for one consistent idiom.
 * Navigation (back / new version / post-delete) is by route.
 */
export function SkillDetailAdminPage({ name }: { name: string }) {
  const { t } = useTranslation("admin");
  const navigate = useNavigate();
  const { data: detail, isLoading } = useAdminSystemSkillDetail(name);
  const toggle = useAdminToggleSystemSkill();

  const [tab, setTab] = useState<"overview" | "files">("overview");
  const [selectedFile, setSelectedFile] = useState<string | null>("SKILL.md");
  const [viewMode, setViewMode] = useState<SkillViewMode>("preview");
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [confirmDelete, setConfirmDelete] = useState(false);

  useEffect(() => {
    setTab("overview");
    setSelectedFile("SKILL.md");
    setViewMode("preview");
    setExpanded(new Set());
  }, [name]);

  const toList = () => navigate("/admin/skills");
  const toggleNode = (path: string) =>
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });

  const isViewingMarkdown = !selectedFile || selectedFile === "SKILL.md" || selectedFile.endsWith(".md");

  return (
    <div className="flex flex-1 flex-col overflow-hidden">
      <NavPanelHeader
        left={
          <PageBreadcrumb
            items={[
              { label: t("sidebar.title", "Admin"), href: "/admin/users" },
              { label: t("skills.title", "System skills"), onClick: toList },
              { label: humanizeSkillName(name) },
            ]}
          />
        }
        right={
          detail ? (
            <div className="flex items-center gap-2.5">
              <span className="text-muted-foreground hidden text-sm sm:inline">
                {detail.enabled ? t("skills.published", "Published") : t("skills.unpublished", "Unpublished")}
              </span>
              <Switch
                checked={detail.enabled}
                onCheckedChange={(enabled) => toggle.mutate({ name: detail.name, enabled })}
                disabled={toggle.isPending}
                aria-label={t("skills.toggle.aria", "Toggle published state")}
              />
              <Button
                variant="outline"
                size="sm"
                className="h-8"
                onClick={() => navigate(`/admin/skills/import?replace=${encodeURIComponent(detail.name)}`)}
              >
                <CloudUpload className="size-3.5" />
                {t("skills.newVersion", "New version")}
              </Button>
              <Button
                variant="ghost"
                size="icon-sm"
                className="text-muted-foreground hover:text-destructive"
                onClick={() => setConfirmDelete(true)}
                aria-label={t("skills.delete.action", "Delete skill")}
              >
                <Trash2 className="size-3.5" />
              </Button>
            </div>
          ) : undefined
        }
      />

      {isLoading ? (
        <div className="min-h-0 flex-1 p-6">
          <DetailSkeleton />
        </div>
      ) : !detail ? (
        <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-3">
          <p className="text-muted-foreground text-sm">{t("skills.notFound", "Skill not found or removed")}</p>
          <Button variant="outline" size="sm" onClick={toList}>
            {t("skills.back", "Back")}
          </Button>
        </div>
      ) : (
        <div className="flex min-h-0 flex-1 flex-col">
          <FilterBar>
            <SegmentedControl
              value={tab}
              onChange={setTab}
              options={[
                { value: "overview", label: t("skills.tabs.overview", "Overview") },
                { value: "files", label: t("skills.tabs.files", "Files") },
              ]}
            />
            <div className="text-muted-foreground ml-auto flex items-center gap-2">
              <span className="hidden font-mono text-xs sm:inline">{detail.name}</span>
              {detail.version && (
                <span className="bg-muted text-2xs rounded px-1.5 py-0.5 font-mono">v{detail.version}</span>
              )}
              {detail.minTier && (
                <span className="bg-muted text-2xs rounded px-1.5 py-0.5 capitalize">{detail.minTier}</span>
              )}
            </div>
          </FilterBar>

          {tab === "overview" ? (
            <div className="min-h-0 flex-1 overflow-y-auto">
              <div className="grid grid-cols-1 gap-4 p-4 lg:grid-cols-[340px_minmax(0,1fr)]">
                <Panel title={t("skills.coverPanel", "Cover")}>
                  <CoverEditor detail={detail} />
                </Panel>
                <Panel title={t("skills.infoPanel", "Details")}>
                  <MetaEditor detail={detail} />
                </Panel>
              </div>
            </div>
          ) : (
            <div className="flex min-h-0 flex-1">
              <FileTree
                tree={detail.tree}
                selectedFile={selectedFile}
                expandedNodes={expanded}
                onSelectFile={(path) => setSelectedFile(path || null)}
                onToggleNode={toggleNode}
              />
              <div className="flex min-w-0 flex-1 flex-col">
                <div className="flex h-10 shrink-0 items-center justify-between border-b px-4">
                  <span className="text-muted-foreground truncate font-mono text-xs">{selectedFile ?? "SKILL.md"}</span>
                  {isViewingMarkdown && <ViewModeToggle value={viewMode} onChange={setViewMode} />}
                </div>
                <div className="min-h-0 flex-1 overflow-hidden">
                  <SkillContent detail={detail} selectedFile={selectedFile} viewMode={viewMode} />
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      <SkillDeleteDialog
        name={confirmDelete ? name : null}
        onOpenChange={(open) => !open && setConfirmDelete(false)}
        onDeleted={toList}
      />
    </div>
  );
}

/** Bordered content panel with a titled header — the Overview tab's building
 *  block (cover / details). Sizes to its content. */
function Panel({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="card flex flex-col overflow-hidden rounded-xl p-0">
      <div className="flex shrink-0 items-center border-b px-4 py-2.5">
        <span className="text-sm font-semibold">{title}</span>
      </div>
      <div className="p-4">{children}</div>
    </div>
  );
}

function sameStringArray(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((v, i) => v === b[i]);
}

/** Details-panel editor for presentational metadata: category (toggle chips) +
 *  example prompts (editable list). Saves by rewriting SKILL.md frontmatter. */
function MetaEditor({ detail }: { detail: SkillDetail }) {
  const { t } = useTranslation("admin");
  const { t: tk } = useTranslation("toolkit");
  const update = useUpdateSkillMeta();

  const [category, setCategory] = useState<SkillCategory[]>(detail.category ?? []);
  const [prompts, setPrompts] = useState<string[]>(detail.examplePrompts ?? []);

  useEffect(() => {
    setCategory(detail.category ?? []);
    setPrompts(detail.examplePrompts ?? []);
  }, [detail.name]);

  const cleanedPrompts = prompts.map((p) => p.trim()).filter(Boolean);
  const dirty =
    !sameStringArray(category, detail.category ?? []) || !sameStringArray(cleanedPrompts, detail.examplePrompts ?? []);
  const error = update.error instanceof Error ? update.error.message : null;

  const reset = () => {
    setCategory(detail.category ?? []);
    setPrompts(detail.examplePrompts ?? []);
    update.reset();
  };

  return (
    <div className="flex flex-col gap-4">
      <div>
        <label className="text-muted-foreground mb-1.5 block text-xs">{t("skills.meta.category", "Categories")}</label>
        <div className="flex flex-wrap gap-1.5">
          {SKILL_CATEGORIES.map((c) => {
            const on = category.includes(c);
            return (
              <button
                key={c}
                type="button"
                onClick={() => setCategory((cur) => (cur.includes(c) ? cur.filter((x) => x !== c) : [...cur, c]))}
                className={cn(
                  "text-2xs inline-flex items-center gap-1.5 rounded-full border px-2 py-1 font-medium transition",
                  on
                    ? "border-foreground/20 bg-muted text-foreground"
                    : "border-border text-muted-foreground hover:bg-muted/50",
                )}
              >
                <span
                  className={cn("size-1.5 rounded-full", on ? SKILL_CATEGORY_META[c].dot : "bg-muted-foreground/30")}
                />
                {tk(`skills.categories.${c}`)}
              </button>
            );
          })}
        </div>
      </div>

      <div>
        <label className="text-muted-foreground mb-1.5 block text-xs">
          {t("skills.meta.prompts", "Example prompts")}
        </label>
        <div className="flex flex-col gap-2">
          {prompts.map((p, i) => (
            <div key={i} className="flex items-center gap-2">
              <Input
                value={p}
                onChange={(e) => setPrompts((cur) => cur.map((x, j) => (j === i ? e.target.value : x)))}
                className="h-8 text-sm"
              />
              <Button
                variant="ghost"
                size="icon-sm"
                className="text-muted-foreground hover:text-destructive shrink-0"
                onClick={() => setPrompts((cur) => cur.filter((_, j) => j !== i))}
              >
                <X className="size-3.5" />
              </Button>
            </div>
          ))}
          {prompts.length < 6 && (
            <Button
              variant="outline"
              size="sm"
              className="self-start"
              onClick={() => setPrompts((cur) => [...cur, ""])}
            >
              <Plus className="size-3.5" />
              {t("skills.meta.addPrompt", "Add prompt")}
            </Button>
          )}
        </div>
      </div>

      <div>
        <label className="text-muted-foreground mb-1.5 block text-xs">
          {t("skills.meta.description", "Description")}
        </label>
        <p className="text-muted-foreground text-sm leading-relaxed">{detail.descriptionZh || detail.description}</p>
      </div>

      <div className="flex items-center justify-end gap-2 border-t pt-3">
        {error && <span className="text-destructive mr-auto text-xs">{error}</span>}
        {dirty && (
          <Button variant="ghost" size="sm" onClick={reset} disabled={update.isPending}>
            {t("skills.meta.reset", "Reset")}
          </Button>
        )}
        <Button
          size="sm"
          onClick={() => update.mutate({ name: detail.name, patch: { category, examplePrompts: cleanedPrompts } })}
          disabled={!dirty || update.isPending}
        >
          {update.isPending && <Loader2 className="size-3.5 animate-spin" />}
          {t("skills.meta.save", "Save")}
        </Button>
      </div>
    </div>
  );
}

/** Procedural cover preview themed by the primary category. */
function SkillCoverPreview({ detail }: { detail: SkillDetail }) {
  const { t } = useTranslation("toolkit");
  const primary = detail.category?.[0];
  const meta = skillCoverMeta(primary);
  const Icon = meta.icon;
  return (
    <div
      className={cn(
        "relative flex aspect-[16/10] flex-col justify-end overflow-hidden rounded-lg bg-gradient-to-br p-4",
        meta.cover,
      )}
    >
      <Icon className={cn("pointer-events-none absolute -top-3 -right-3 size-28 -rotate-6 opacity-10", meta.tint)} />
      {primary && (
        <span className={cn("text-2xs font-medium tracking-wider uppercase", meta.tint)}>
          {t(`skills.categories.${primary}`)}
        </span>
      )}
      <span className="mt-1 text-lg font-semibold text-white">{humanizeSkillName(detail.name)}</span>
    </div>
  );
}

/** Cover panel body — live preview (uploaded image or procedural) + upload /
 *  remove controls. Uploaded cover wins; removing falls back to procedural. */
function CoverEditor({ detail }: { detail: SkillDetail }) {
  const { t } = useTranslation("admin");
  const setCover = useSetSkillCover();
  const removeCover = useRemoveSkillCover();
  const inputRef = useRef<HTMLInputElement>(null);
  const busy = setCover.isPending || removeCover.isPending;
  const error = setCover.error instanceof Error ? setCover.error.message : null;

  return (
    <div className="flex flex-col gap-3">
      {detail.coverImage ? (
        <div className="aspect-[16/10] overflow-hidden rounded-lg border">
          <img src={detail.coverImage} alt="" className="size-full object-cover" />
        </div>
      ) : (
        <SkillCoverPreview detail={detail} />
      )}

      <input
        ref={inputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp,image/gif"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (file) setCover.mutate({ name: detail.name, file });
        }}
      />
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" size="sm" onClick={() => inputRef.current?.click()} disabled={busy}>
          {setCover.isPending ? <Loader2 className="size-3.5 animate-spin" /> : <ImagePlus className="size-3.5" />}
          {t("skills.cover.upload", "Upload image")}
        </Button>
        {detail.coverImage && (
          <Button
            variant="ghost"
            size="sm"
            className="text-muted-foreground hover:text-destructive"
            onClick={() => removeCover.mutate({ name: detail.name })}
            disabled={busy}
          >
            {t("skills.cover.remove", "Remove")}
          </Button>
        )}
      </div>
      {error && <p className="text-destructive text-xs">{error}</p>}
      <p className="text-muted-foreground text-xs">
        {t("skills.cover.hint", "PNG / JPEG / WebP, max 2 MB. Leave empty for a category-themed cover.")}
      </p>
    </div>
  );
}

function SkillContent({
  detail,
  selectedFile,
  viewMode,
}: {
  detail: SkillDetail;
  selectedFile: string | null;
  viewMode: SkillViewMode;
}) {
  const { t } = useTranslation("admin");
  const fileFetch = useAdminSystemSkillFile(detail.name, selectedFile);

  if (!selectedFile || selectedFile === "SKILL.md") {
    return <SkillMdView detail={detail} viewMode={viewMode} />;
  }

  return (
    <FileContentView
      filePath={selectedFile}
      data={fileFetch.data}
      isLoading={fileFetch.isLoading}
      viewMode={viewMode}
      emptyLabel={t("skills.preview.unavailable", "Unable to load")}
    />
  );
}
