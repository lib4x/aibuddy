import { useRef, useState } from "react";
import { AlertCircle, FileText, Loader2, RefreshCw, Trash2 } from "lucide-react";
import { useTranslation } from "react-i18next";

import type { AdminSystemSkill, SkillDetail } from "@zapvol/common";

import { cn } from "@/lib/utils";
import { NavPanelHeader } from "@/components/layout/nav-panel-header";
import { PageBreadcrumb } from "@/components/layout/page-breadcrumb";
import {
  DetailSkeleton,
  FileContentView,
  FileTree,
  SkillMdView,
  ViewModeToggle,
  type SkillViewMode,
} from "@/components/skill-viewer";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import {
  useAdminDeleteSystemSkill,
  useAdminRefreshSystemSkillCache,
  useAdminSystemSkillDetail,
  useAdminSystemSkillFile,
  useAdminSystemSkills,
  useAdminToggleSystemSkill,
  useAdminUploadSystemSkill,
} from "@/hooks/queries/use-admin";

// ============================================================================
// Page
// ============================================================================

/**
 * Admin skill library — mirrors `/toolkit/skills`'s split layout (list left,
 * detail right) but in the admin context: actions are publish/unpublish,
 * delete, upload, and "refresh cache" (admin's lever for out-of-band R2
 * mutations).
 *
 * State is local — admin's selections shouldn't bleed into the end-user
 * toolkit's Zustand store, and a single page doesn't need a global store.
 */
export function SkillsAdminPage() {
  const { t } = useTranslation("admin");
  const { data, isLoading, error } = useAdminSystemSkills();
  const refresh = useAdminRefreshSystemSkillCache();

  const [selectedName, setSelectedName] = useState<string | null>(null);
  const [selectedFile, setSelectedFile] = useState<string>("SKILL.md");
  const [viewMode, setViewMode] = useState<SkillViewMode>("preview");
  const [uploadOpen, setUploadOpen] = useState(false);
  const [confirmDeleteName, setConfirmDeleteName] = useState<string | null>(null);

  const skills = (data ?? []) as AdminSystemSkill[];

  const selectSkill = (name: string) => {
    setSelectedName(name);
    setSelectedFile("SKILL.md");
  };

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
            <Button variant="outline" size="sm" className="h-8" onClick={() => setUploadOpen(true)}>
              <FileText className="size-3.5" />
              {t("skills.upload.action", "Upload")}
            </Button>
          </div>
        }
      />

      <div className="min-h-0 flex-1 px-5 pb-4">
        <div className="bg-card flex h-full overflow-hidden rounded-xl border shadow-sm">
          {/* List */}
          <div className="flex w-64 shrink-0 flex-col border-r">
            <SkillList
              skills={skills}
              isLoading={isLoading}
              error={error}
              selectedName={selectedName}
              onSelect={selectSkill}
              onOpenUpload={() => setUploadOpen(true)}
            />
          </div>

          {/* Detail */}
          <div className="min-w-0 flex-1">
            {selectedName ? (
              <SkillDetailPanel
                name={selectedName}
                selectedFile={selectedFile}
                onSelectFile={setSelectedFile}
                viewMode={viewMode}
                onSetViewMode={setViewMode}
                onRequestDelete={(n) => setConfirmDeleteName(n)}
              />
            ) : (
              <EmptySelection skillsExist={skills.length > 0} />
            )}
          </div>
        </div>
      </div>

      <SkillUploadDialog open={uploadOpen} onOpenChange={setUploadOpen} onUploaded={selectSkill} />
      <SkillDeleteDialog
        name={confirmDeleteName}
        onOpenChange={(open) => !open && setConfirmDeleteName(null)}
        onDeleted={(n) => {
          if (selectedName === n) setSelectedName(null);
          setConfirmDeleteName(null);
        }}
      />
    </div>
  );
}

// ============================================================================
// List
// ============================================================================

function SkillList({
  skills,
  isLoading,
  error,
  selectedName,
  onSelect,
  onOpenUpload,
}: {
  skills: AdminSystemSkill[];
  isLoading: boolean;
  error: unknown;
  selectedName: string | null;
  onSelect: (name: string) => void;
  onOpenUpload: () => void;
}) {
  const { t } = useTranslation("admin");

  if (isLoading) {
    return (
      <div className="space-y-1.5 p-3">
        {Array.from({ length: 8 }).map((_, i) => (
          <Skeleton key={i} className="h-7 w-full" />
        ))}
      </div>
    );
  }

  if (error) {
    const message = error instanceof Error ? error.message : t("skills.empty", "No system skills yet");
    return (
      <div className="flex h-40 flex-col items-center justify-center gap-2 p-3 text-center">
        <AlertCircle className="text-destructive size-6" />
        <p className="text-destructive text-xs">{message}</p>
      </div>
    );
  }

  if (skills.length === 0) {
    return (
      <div className="flex h-40 flex-col items-center justify-center gap-2 px-3 text-center">
        <p className="text-muted-foreground text-xs">{t("skills.empty", "No system skills yet")}</p>
        <Button variant="outline" size="sm" onClick={onOpenUpload}>
          <FileText className="size-3.5" />
          {t("skills.upload.action", "Upload")}
        </Button>
      </div>
    );
  }

  return (
    <ScrollArea className="min-h-0 flex-1">
      <div className="space-y-0.5 p-2">
        {skills.map((skill) => {
          const isActive = selectedName === skill.name;
          const uploader = skill.uploaderName ?? t("skills.uploadedBy.system", "system");
          const rel = relativeTimeKey(skill.uploadedAt);
          const when = rel ? t(rel.key, rel.fallback, rel.params) : new Date(skill.uploadedAt).toLocaleDateString();
          return (
            <button
              key={skill.name}
              onClick={() => onSelect(skill.name)}
              className={cn(
                "flex w-full flex-col gap-0.5 rounded-md px-2 py-1.5 text-left text-sm transition-colors",
                isActive ? "bg-accent text-accent-foreground" : "hover:bg-accent/50",
              )}
            >
              <div className="flex w-full items-center gap-2">
                <span className="min-w-0 flex-1 truncate">{skill.name}</span>
                {!skill.enabled && (
                  <span className="text-muted-foreground text-xs tracking-wide uppercase opacity-70">off</span>
                )}
              </div>
              <span className="text-muted-foreground truncate text-xs">
                {t("skills.uploadedBy.label", "by {{name}} · {{when}}", { name: uploader, when })}
              </span>
            </button>
          );
        })}
      </div>
    </ScrollArea>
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

// ============================================================================
// Detail panel
// ============================================================================

function SkillDetailPanel({
  name,
  selectedFile,
  onSelectFile,
  viewMode,
  onSetViewMode,
  onRequestDelete,
}: {
  name: string;
  selectedFile: string;
  onSelectFile: (path: string) => void;
  viewMode: SkillViewMode;
  onSetViewMode: (m: SkillViewMode) => void;
  onRequestDelete: (name: string) => void;
}) {
  const { data: detail, isLoading } = useAdminSystemSkillDetail(name);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());

  const toggleNode = (path: string) =>
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });

  if (isLoading || !detail) return <DetailSkeleton />;

  const isSkillMd = selectedFile === "SKILL.md";
  const isViewingMarkdown = isSkillMd || selectedFile.endsWith(".md");

  return (
    <div className="flex h-full flex-col">
      <TopBar
        detail={detail}
        showViewToggle={isViewingMarkdown}
        viewMode={viewMode}
        onSetViewMode={onSetViewMode}
        onRequestDelete={onRequestDelete}
      />
      <div className="flex min-h-0 flex-1 overflow-hidden">
        <FileTree
          tree={detail.tree}
          selectedFile={selectedFile}
          expandedNodes={expanded}
          onSelectFile={onSelectFile}
          onToggleNode={toggleNode}
        />
        <div className="min-w-0 flex-1 overflow-hidden">
          <ContentArea detail={detail} selectedFile={selectedFile} viewMode={viewMode} />
        </div>
      </div>
    </div>
  );
}

// ============================================================================
// Top bar
// ============================================================================

function TopBar({
  detail,
  showViewToggle,
  viewMode,
  onSetViewMode,
  onRequestDelete,
}: {
  detail: SkillDetail;
  showViewToggle: boolean;
  viewMode: SkillViewMode;
  onSetViewMode: (m: SkillViewMode) => void;
  onRequestDelete: (name: string) => void;
}) {
  const { t } = useTranslation("admin");
  const toggle = useAdminToggleSystemSkill();

  return (
    <div className="flex h-11 shrink-0 items-center px-4">
      <h2 className="min-w-0 flex-1 truncate text-sm font-semibold">{detail.name}</h2>
      <div className="flex items-center gap-2.5">
        {detail.minTier && (
          <span className="bg-muted text-muted-foreground text-2xs rounded px-1.5 py-0.5 capitalize">
            {detail.minTier}
          </span>
        )}
        {showViewToggle && <ViewModeToggle value={viewMode} onChange={onSetViewMode} />}
        <Switch
          checked={detail.enabled}
          onCheckedChange={(enabled) => toggle.mutate({ name: detail.name, enabled })}
          disabled={toggle.isPending}
          aria-label={t("skills.toggle.aria", "Toggle published state")}
        />
        <Button
          variant="ghost"
          size="icon-sm"
          className="text-muted-foreground hover:text-destructive"
          onClick={() => onRequestDelete(detail.name)}
          aria-label={t("skills.delete.action", "Delete skill")}
        >
          <Trash2 className="size-3.5" />
        </Button>
      </div>
    </div>
  );
}

// ============================================================================
// Content area
// ============================================================================

function ContentArea({
  detail,
  selectedFile,
  viewMode,
}: {
  detail: SkillDetail;
  selectedFile: string;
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

// ============================================================================
// Empty selection
// ============================================================================

function EmptySelection({ skillsExist }: { skillsExist: boolean }) {
  const { t } = useTranslation("admin");
  return (
    <div className="flex h-full items-center justify-center">
      <p className="text-muted-foreground text-sm">
        {skillsExist
          ? t("skills.selectSkill", "Select a skill to view details")
          : t("skills.empty", "No system skills yet")}
      </p>
    </div>
  );
}

// ============================================================================
// Upload dialog
// ============================================================================

function SkillUploadDialog({
  open,
  onOpenChange,
  onUploaded,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onUploaded: (name: string) => void;
}) {
  const { t } = useTranslation("admin");
  const upload = useAdminUploadSystemSkill();
  const inputRef = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);

  const reset = () => {
    setFile(null);
    upload.reset();
    if (inputRef.current) inputRef.current.value = "";
  };

  const onSubmit = () => {
    if (!file) return;
    upload.mutate(file, {
      onSuccess: (result) => {
        reset();
        onOpenChange(false);
        onUploaded(result.name);
      },
    });
  };

  const errorMessage = upload.error instanceof Error ? upload.error.message : null;

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) reset();
        onOpenChange(next);
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("skills.upload.title", "Upload system skill")}</DialogTitle>
          <DialogDescription>
            {t(
              "skills.upload.description",
              "Upload a .zip with SKILL.md. A skill with the same name will be replaced.",
            )}
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <button
            type="button"
            onClick={() => inputRef.current?.click()}
            className="border-input hover:border-foreground/30 hover:bg-accent/30 flex w-full flex-col items-center justify-center gap-2 rounded-md border border-dashed px-4 py-8 text-sm transition-colors"
          >
            <FileText className="text-muted-foreground size-6" />
            <span className="text-foreground/80">
              {file ? file.name : t("skills.upload.choose", "Click to choose a .zip file")}
            </span>
            {file && <span className="text-muted-foreground text-xs">{(file.size / 1024).toFixed(1)} KB</span>}
          </button>
          <input
            ref={inputRef}
            type="file"
            accept=".zip,application/zip,application/x-zip-compressed"
            className="hidden"
            onChange={(e) => {
              setFile(e.target.files?.[0] ?? null);
              upload.reset();
            }}
          />
          {errorMessage && (
            <p className="text-destructive bg-destructive/10 rounded-md px-3 py-2 text-xs">{errorMessage}</p>
          )}
        </div>
        <DialogFooter>
          <Button variant="outline" size="sm" onClick={() => onOpenChange(false)}>
            {t("skills.upload.cancel", "Cancel")}
          </Button>
          <Button size="sm" onClick={onSubmit} disabled={!file || upload.isPending}>
            {upload.isPending && <Loader2 className="size-3.5 animate-spin" />}
            {upload.isPending ? t("skills.upload.uploading", "Uploading…") : t("skills.upload.submit", "Upload")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ============================================================================
// Delete dialog
// ============================================================================

function SkillDeleteDialog({
  name,
  onOpenChange,
  onDeleted,
}: {
  name: string | null;
  onOpenChange: (open: boolean) => void;
  onDeleted: (name: string) => void;
}) {
  const { t } = useTranslation("admin");
  const remove = useAdminDeleteSystemSkill();

  const onConfirm = () => {
    if (!name) return;
    remove.mutate(name, {
      onSuccess: () => onDeleted(name),
    });
  };

  const errorMessage = remove.error instanceof Error ? remove.error.message : null;

  return (
    <Dialog
      open={Boolean(name)}
      onOpenChange={(next) => {
        if (!next) remove.reset();
        onOpenChange(next);
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("skills.delete.title", "Delete system skill")}</DialogTitle>
          <DialogDescription>
            {t(
              "skills.delete.description",
              'This will permanently remove "{{name}}" from the system library for all users. This cannot be undone.',
              { name },
            )}
          </DialogDescription>
        </DialogHeader>
        {errorMessage && (
          <p className="text-destructive bg-destructive/10 rounded-md px-3 py-2 text-xs">{errorMessage}</p>
        )}
        <DialogFooter>
          <Button variant="outline" size="sm" onClick={() => onOpenChange(false)} disabled={remove.isPending}>
            {t("skills.delete.cancel", "Cancel")}
          </Button>
          <Button variant="destructive" size="sm" onClick={onConfirm} disabled={remove.isPending}>
            {remove.isPending && <Loader2 className="size-3.5 animate-spin" />}
            {remove.isPending ? t("skills.delete.deleting", "Deleting…") : t("skills.delete.confirm", "Delete")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
