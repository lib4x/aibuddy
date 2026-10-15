import { useEffect, useRef, useState } from "react";
import { CloudUpload, Eye, ImagePlus, Loader2, Plus, Trash2, X } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useNavigate, useSearchParams } from "react-router-dom";
import { toast } from "sonner";

import type { SkillCategory, SkillDetail } from "@aibuddy/common";
import { SKILL_CATEGORIES } from "@aibuddy/common";
import { ApiError } from "@aibuddy/app/api/request";
import { NavPanelHeader } from "@aibuddy/app/components/layout/nav-panel-header";
import { PageBreadcrumb } from "@aibuddy/app/components/layout/page-breadcrumb";
import { SkillDetailDialog as SkillPreviewDialog } from "@aibuddy/app/components/skill-gallery/skill-detail-dialog";
import { SkillCover } from "@aibuddy/app/components/skill-gallery/skill-list-item";
import {
  DetailSkeleton,
  FileContentView,
  FileTree,
  SkillMdView,
  ViewModeToggle,
  type SkillViewMode,
} from "@aibuddy/app/components/skill-viewer";
import { Button } from "@aibuddy/app/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@aibuddy/app/components/ui/dialog";
import { Input } from "@aibuddy/app/components/ui/input";
import { SaveButton } from "@aibuddy/app/components/ui/save-button";
import { SegmentedControl } from "@aibuddy/app/components/ui/segmented-control";
import { Switch } from "@aibuddy/app/components/ui/switch";
import { Textarea } from "@aibuddy/app/components/ui/textarea";
import { humanizeSkillName } from "@aibuddy/app/lib/skill-category";
import { skillCoverUrl, skillDisplayName, skillExamplePrompts } from "@aibuddy/app/lib/skill-presentation";
import { cn } from "@aibuddy/app/lib/utils";
import {
  useAdminSystemSkillDetail,
  useAdminSystemSkillFile,
  useAdminToggleSystemSkill,
  useSetSkillCover,
  useUpdateSkillMeta,
} from "@aibuddy/web-admin/hooks/use-admin";

import { SkillDeleteDialog } from "./skill-admin-shared";
import { SkillImportDialog } from "./skill-import-dialog";

export function SkillDetailAdminPage({ name }: { name: string }) {
  const { t, i18n } = useTranslation("admin");
  const navigate = useNavigate();
  const { data: detail, isLoading, error, refetch } = useAdminSystemSkillDetail(name);
  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
      <NavPanelHeader
        left={
          <PageBreadcrumb
            items={[
              { label: t("sidebar.title"), href: "/admin/users" },
              { label: t("skills.title"), href: "/admin/skills" },
              { label: detail ? skillDisplayName(detail, i18n.language) : humanizeSkillName(name) },
            ]}
          />
        }
      />
      {isLoading ? (
        <div className="p-6">
          <DetailSkeleton />
        </div>
      ) : error ? (
        <div role="alert" className="space-y-3 p-6 text-center">
          <p>{error instanceof Error ? error.message : t("skills.notFound")}</p>
          <Button variant="outline" onClick={() => void refetch()}>
            {t("skills.sync.recheck")}
          </Button>
        </div>
      ) : detail ? (
        <SkillEditor key={name} detail={detail} onDeleted={() => navigate("/admin/skills")} />
      ) : (
        <p className="text-muted-foreground p-10 text-center">{t("skills.notFound")}</p>
      )}
    </div>
  );
}

function saveErrorTab(error: unknown): "overview" | "examples" | "files" {
  const message = error instanceof Error ? error.message : "";
  if (error instanceof ApiError && ["SKILL_SOURCE_INVALID", "SKILL_METADATA_REWRITE_FAILED"].includes(error.code))
    return "files";
  if (/SKILL\.md|frontmatter/i.test(message)) return "files";
  if (/examplePrompts|example_prompts|use cases/i.test(message)) return "examples";
  return "overview";
}

function presentationFields(detail: SkillDetail) {
  return {
    displayName: detail.displayName ?? "",
    displayNameZh: detail.displayNameZh ?? "",
    summary: detail.summary ?? "",
    summaryZh: detail.summaryZh ?? "",
    publisher: detail.publisher ?? "",
  };
}

function SkillEditor({ detail, onDeleted }: { detail: SkillDetail; onDeleted: () => void }) {
  const { t, i18n } = useTranslation("admin");
  const { t: tk } = useTranslation("toolkit");
  const [params, setParams] = useSearchParams();
  const tab = params.get("tab") === "files" ? "files" : params.get("tab") === "examples" ? "examples" : "overview";
  const setTab = (value: string) => {
    const next = new URLSearchParams(params);
    if (value === "overview") next.delete("tab");
    else next.set("tab", value);
    setParams(next, { replace: true });
  };
  const [language, setLanguage] = useState<"zh" | "default">(i18n.language.startsWith("zh") ? "zh" : "default");
  const [presentation, setPresentation] = useState(() => presentationFields(detail));
  const [category, setCategory] = useState<SkillCategory[]>(detail.category ?? []);
  const [prompts, setPrompts] = useState<string[]>(detail.examplePrompts ?? []);
  const [promptsZh, setPromptsZh] = useState<string[]>(detail.examplePromptsZh ?? []);
  const previousDetail = useRef(detail);
  useEffect(() => {
    const previous = previousDetail.current;
    if (previous === detail) return;
    previousDetail.current = detail;
    // Refresh clean drafts after an import while preserving local edits during
    // unrelated cover, publication or background query updates.
    if (
      JSON.stringify(presentation) === JSON.stringify(presentationFields(previous)) &&
      JSON.stringify(category) === JSON.stringify(previous.category ?? []) &&
      JSON.stringify(prompts) === JSON.stringify(previous.examplePrompts ?? []) &&
      JSON.stringify(promptsZh) === JSON.stringify(previous.examplePromptsZh ?? [])
    ) {
      setPresentation(presentationFields(detail));
      setCategory(detail.category ?? []);
      setPrompts(detail.examplePrompts ?? []);
      setPromptsZh(detail.examplePromptsZh ?? []);
    }
  }, [detail, presentation, category, prompts, promptsZh]);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [coverOpen, setCoverOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [selectedFile, setSelectedFile] = useState<string | null>("SKILL.md");
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [viewMode, setViewMode] = useState<SkillViewMode>("preview");
  const update = useUpdateSkillMeta();
  const saveError =
    update.error instanceof Error ? update.error.message : update.error ? t("skills.maintenance.failed") : null;
  const missingFileField = saveError?.match(/missing ['"]([^'"]+)['"] in frontmatter/i)?.[1];
  const rewriteFailed = update.error instanceof ApiError && update.error.code === "SKILL_METADATA_REWRITE_FAILED";
  const errorTab = saveError ? saveErrorTab(update.error) : null;
  const toggle = useAdminToggleSystemSkill();
  const enabled = toggle.isPending ? (toggle.variables?.enabled ?? detail.enabled) : detail.enabled;
  const clean = (items: string[]) => items.map((item) => item.trim()).filter(Boolean);
  const cleanedPrompts = clean(prompts);
  const cleanedPromptsZh = clean(promptsZh);
  const patch = { ...presentation, category, examplePrompts: cleanedPrompts, examplePromptsZh: cleanedPromptsZh };
  const dirty =
    JSON.stringify(patch) !==
    JSON.stringify({
      ...presentationFields(detail),
      category: detail.category ?? [],
      examplePrompts: detail.examplePrompts ?? [],
      examplePromptsZh: detail.examplePromptsZh ?? [],
    });
  const examplesValid =
    [cleanedPrompts, cleanedPromptsZh].every(
      (items) =>
        items.length === 0 || (items.length >= 3 && items.length <= 5 && items.every((item) => item.length <= 300)),
    ) &&
    (cleanedPrompts.length >= 3 || cleanedPromptsZh.length >= 3);
  const activePrompts = language === "zh" ? promptsZh : prompts;
  const activeCount = clean(activePrompts).length;
  const otherPrompts = language === "zh" ? cleanedPrompts : cleanedPromptsZh;
  const activeCountError =
    activeCount > 5
      ? t("skills.editor.tooManyExamples")
      : activeCount > 0 && activeCount < 3
        ? t("skills.editor.moreExamples", { count: 3 - activeCount })
        : activeCount === 0 && otherPrompts.length === 0
          ? t("skills.editor.emptyExamples")
          : null;
  const otherExamplesInvalid =
    otherPrompts.length > 0 &&
    (otherPrompts.length < 3 || otherPrompts.length > 5 || otherPrompts.some((prompt) => prompt.length > 300));
  const setActivePrompts = language === "zh" ? setPromptsZh : setPrompts;
  const nameField = language === "zh" ? "displayNameZh" : "displayName";
  const summaryField = language === "zh" ? "summaryZh" : "summary";
  const preview = { ...detail, ...patch };
  const isMarkdown = !selectedFile || selectedFile.endsWith(".md");
  const reset = () => {
    setPresentation(presentationFields(detail));
    setCategory(detail.category ?? []);
    setPrompts(detail.examplePrompts ?? []);
    setPromptsZh(detail.examplePromptsZh ?? []);
    update.reset();
  };
  const save = () =>
    update.mutate(
      { name: detail.name, patch },
      {
        onError: (error) => {
          setTab(saveErrorTab(error));
          if (saveErrorTab(error) === "files") setSelectedFile("SKILL.md");
        },
        onSuccess: (saved) => {
          setPresentation(presentationFields(saved));
          setCategory(saved.category ?? []);
          setPrompts(saved.examplePrompts ?? []);
          setPromptsZh(saved.examplePromptsZh ?? []);
          toast.success(t("skills.editor.savedToast"));
        },
      },
    );

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
      <div className="flex min-h-0 w-full flex-1 flex-col">
        <header className="flex shrink-0 items-center gap-4 px-5 py-3 sm:gap-5 sm:px-8">
          <button
            type="button"
            className="focus-visible:outline-ring group relative shrink-0 overflow-hidden rounded-md focus-visible:outline-2"
            aria-label={t("skills.cover.upload")}
            onClick={() => setCoverOpen(true)}
          >
            <SkillCover skill={detail} className="w-16 sm:w-20" />
            <span className="bg-background/90 text-foreground group-hover:bg-background absolute inset-x-0 bottom-0 flex items-center justify-center gap-1 px-1 py-1.5 text-xs backdrop-blur-sm transition-colors">
              <ImagePlus className="size-3.5 shrink-0" aria-hidden="true" />
              {t(detail.coverImage ? "skills.cover.change" : "skills.cover.uploadShort")}
            </span>
          </button>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <span className="text-muted-foreground text-xs">
                {tk("skills.sourceSystem")}
                {detail.version && ` · v${detail.version}`}
              </span>
              <div className="flex items-center gap-2">
                <span className="text-muted-foreground text-xs" role="status">
                  {toggle.isPending
                    ? t("skills.maintenance.saving")
                    : t(enabled ? "skills.published" : "skills.unpublished")}
                </span>
                <Switch
                  checked={enabled}
                  disabled={toggle.isPending}
                  aria-busy={toggle.isPending}
                  className={toggle.isPending ? "disabled:opacity-100" : undefined}
                  aria-label={t("skills.toggle.aria")}
                  onCheckedChange={(enabled) => toggle.mutate({ name: detail.name, enabled })}
                />
              </div>
            </div>
            <h1 className="mt-1 text-lg font-semibold break-words sm:text-xl">
              {skillDisplayName(detail, i18n.language)}
            </h1>
            <p className="text-muted-foreground mt-1 text-xs break-all">
              {detail.name}
              {detail.updatedAt &&
                Number.isFinite(Date.parse(detail.updatedAt)) &&
                ` · ${new Date(detail.updatedAt).toLocaleDateString(i18n.language)}`}
            </p>
            <div className="mt-2 flex flex-wrap items-center gap-2 [&_button]:rounded-sm">
              <Button
                variant="ghost"
                size="sm"
                disabled={dirty || update.isPending}
                title={dirty ? t("skills.editor.saveBeforeImport") : undefined}
                onClick={() => setImportOpen(true)}
              >
                <CloudUpload className="size-4" />
                {t("skills.newVersion")}
              </Button>
              <Button
                variant="ghost"
                size="icon-sm"
                className="text-muted-foreground hover:text-destructive"
                onClick={() => setConfirmDelete(true)}
                aria-label={t("skills.delete.action")}
              >
                <Trash2 className="size-4" />
              </Button>
            </div>
          </div>
        </header>
        <div
          className="flex shrink-0 gap-6 border-b px-5 sm:px-8"
          role="group"
          aria-label={t("skills.editor.sections")}
        >
          {(["overview", "examples", "files"] as const).map((value) => (
            <button
              key={value}
              type="button"
              aria-pressed={tab === value}
              onClick={() => setTab(value)}
              className={cn(
                "cursor-pointer border-b-2 px-0 py-2 text-sm transition-colors",
                tab === value
                  ? "border-foreground font-medium"
                  : "text-muted-foreground hover:text-foreground border-transparent",
              )}
            >
              {t(
                value === "overview"
                  ? "skills.editor.presentation"
                  : value === "examples"
                    ? "skills.editor.examples"
                    : "skills.tabs.files",
              )}
              {errorTab === value && (
                <span className="text-destructive ml-1.5 text-xs">{t("skills.editor.needsAttention")}</span>
              )}
            </button>
          ))}
        </div>
        <div className="flex min-h-0 flex-1 flex-col overflow-y-auto p-5 sm:px-8 sm:py-6">
          {saveError && tab === errorTab && (
            <div role="alert" className="bg-destructive/5 text-destructive mb-5 rounded-md p-4 text-sm">
              <p className="font-medium">
                {rewriteFailed
                  ? t("skills.editor.rewriteFailed")
                  : missingFileField
                    ? t("skills.editor.fileFieldError", { field: missingFileField })
                    : t("skills.editor.saveFailed")}
              </p>
              <p className="mt-1 text-xs">
                {rewriteFailed
                  ? t("skills.editor.rewriteHelp")
                  : missingFileField
                    ? t("skills.editor.fileFieldHelp", { field: missingFileField })
                    : saveError}
              </p>
              {missingFileField && (
                <Button
                  variant="link"
                  size="sm"
                  className="mt-2 h-auto p-0 text-inherit"
                  onClick={() => {
                    setSelectedFile("SKILL.md");
                    setTab("files");
                  }}
                >
                  {t("skills.editor.inspectFile")}
                </Button>
              )}
            </div>
          )}
          {tab !== "files" && (
            <div className="mb-6 flex flex-wrap items-center justify-between gap-4">
              <div>
                <h2 className="text-base font-medium">
                  {t(tab === "overview" ? "skills.editor.presentationTitle" : "skills.editor.examplesTitle")}
                </h2>
                <p className="text-muted-foreground mt-1 text-xs">
                  {t(tab === "overview" ? "skills.editor.presentationHint" : "skills.editor.examplesHint")}
                </p>
              </div>
              <SegmentedControl
                value={language}
                onChange={setLanguage}
                size="sm"
                options={[
                  { value: "zh", label: t("skills.editor.chinese") },
                  { value: "default", label: t("skills.editor.defaultLanguage") },
                ]}
              />
            </div>
          )}
          {tab === "overview" && (
            <fieldset disabled={update.isPending} className="space-y-6">
              {!examplesValid && (
                <Button variant="link" size="sm" className="h-auto p-0" onClick={() => setTab("examples")}>
                  {t("skills.editor.completeExamples")}
                </Button>
              )}
              <div className="grid gap-5 sm:grid-cols-2">
                <label className="space-y-2 text-sm">
                  <span>{t(`skills.presentation.${nameField}`)}</span>
                  <Input
                    maxLength={100}
                    value={presentation[nameField]}
                    onChange={(e) => setPresentation((current) => ({ ...current, [nameField]: e.target.value }))}
                  />
                </label>
                <label className="space-y-2 text-sm">
                  <span>{t("skills.presentation.publisher")}</span>
                  <Input
                    maxLength={100}
                    value={presentation.publisher}
                    onChange={(e) => setPresentation((current) => ({ ...current, publisher: e.target.value }))}
                  />
                </label>
                <label className="space-y-2 text-sm sm:col-span-2">
                  <span>{t(`skills.presentation.${summaryField}`)}</span>
                  <Textarea
                    rows={3}
                    maxLength={500}
                    value={presentation[summaryField]}
                    onChange={(e) => setPresentation((current) => ({ ...current, [summaryField]: e.target.value }))}
                  />
                </label>
              </div>
              <div>
                <p className="mb-2 text-sm">{t("skills.meta.category")}</p>
                <div className="flex flex-wrap gap-2">
                  {SKILL_CATEGORIES.map((c) => (
                    <button
                      type="button"
                      key={c}
                      aria-pressed={category.includes(c)}
                      onClick={() =>
                        setCategory((current) =>
                          current.includes(c) ? current.filter((item) => item !== c) : [...current, c],
                        )
                      }
                      className={cn(
                        "rounded-sm border px-3 py-1.5 text-xs transition-colors",
                        category.includes(c)
                          ? "bg-muted border-foreground/30"
                          : "text-muted-foreground border-border hover:bg-muted/50",
                      )}
                    >
                      {tk(`skills.categories.${c}`)}
                    </button>
                  ))}
                </div>
              </div>
            </fieldset>
          )}
          {tab === "examples" && (
            <fieldset disabled={update.isPending} className="space-y-3">
              <p className="text-muted-foreground text-xs">{t("skills.editor.exampleCount", { count: activeCount })}</p>
              {activeCountError && (
                <p id="skill-examples-count-error" role="status" className="text-destructive text-xs">
                  {activeCountError}
                </p>
              )}
              {otherExamplesInvalid && (
                <Button
                  variant="link"
                  size="sm"
                  className="text-destructive h-auto p-0"
                  onClick={() => setLanguage(language === "zh" ? "default" : "zh")}
                >
                  {t("skills.editor.checkOtherLanguage")}
                </Button>
              )}
              {activePrompts.map((prompt, index) => (
                <div key={index} className="flex items-start gap-3">
                  <span className="text-muted-foreground pt-3 text-xs tabular-nums">
                    {String(index + 1).padStart(2, "0")}
                  </span>
                  <div className="min-w-0 flex-1 space-y-1">
                    <Textarea
                      rows={2}
                      maxLength={300}
                      aria-invalid={prompt.trim().length > 300}
                      aria-describedby={`skill-example-help-${language}-${index}`}
                      value={prompt}
                      aria-label={t("skills.editor.exampleNumber", { number: index + 1 })}
                      onChange={(e) =>
                        setActivePrompts((current) => current.map((item, i) => (i === index ? e.target.value : item)))
                      }
                    />
                    <p
                      id={`skill-example-help-${language}-${index}`}
                      className={cn(
                        "text-right text-xs tabular-nums",
                        prompt.trim().length > 300 ? "text-destructive" : "text-muted-foreground",
                      )}
                    >
                      {prompt.trim().length > 300
                        ? t("skills.editor.exampleTooLong", { count: prompt.trim().length - 300 })
                        : `${prompt.length} / 300`}
                    </p>
                  </div>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label={t("skills.editor.removeExample", { number: index + 1 })}
                    onClick={() => setActivePrompts((current) => current.filter((_, i) => i !== index))}
                  >
                    <X className="size-4" />
                  </Button>
                </div>
              ))}
              <Button
                variant="outline"
                size="sm"
                disabled={activePrompts.length >= 5}
                onClick={() => setActivePrompts((current) => [...current, ""])}
              >
                <Plus className="size-4" />
                {t("skills.meta.addPrompt")}
              </Button>
            </fieldset>
          )}
          {tab === "files" && (
            <div className="flex min-h-80 flex-1 flex-col">
              <p className="text-muted-foreground mb-4 text-xs">{t("skills.editor.filesHint")}</p>
              <div className="flex min-h-0 flex-1 flex-col overflow-hidden sm:flex-row">
                <div className="h-32 shrink-0 overflow-auto sm:h-full [&>div]:w-full sm:[&>div]:w-48">
                  <FileTree
                    tree={detail.tree}
                    selectedFile={selectedFile}
                    expandedNodes={expanded}
                    onSelectFile={setSelectedFile}
                    onToggleNode={(path) =>
                      setExpanded((current) => {
                        const next = new Set(current);
                        if (next.has(path)) next.delete(path);
                        else next.add(path);
                        return next;
                      })
                    }
                  />
                </div>
                <div className="flex min-h-0 min-w-0 flex-1 flex-col sm:border-l">
                  <div className="flex items-center justify-between gap-3 px-4 py-2">
                    <span className="text-muted-foreground truncate font-mono text-xs">{selectedFile}</span>
                    {isMarkdown && <ViewModeToggle value={viewMode} onChange={setViewMode} />}
                  </div>
                  <div className="min-h-0 flex-1 overflow-hidden">
                    <SkillContent detail={detail} selectedFile={selectedFile} viewMode={viewMode} />
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>
        <footer className="shrink-0 space-y-2 border-t px-5 py-2 sm:px-8">
          <div className="flex flex-wrap items-center gap-2 [&_button]:rounded-sm">
            <p className="text-muted-foreground mr-auto text-xs" role="status">
              {t(
                update.isPending
                  ? "skills.maintenance.saving"
                  : dirty
                    ? "skills.editor.unsaved"
                    : "skills.editor.saved",
              )}
            </p>
            {dirty && (
              <Button variant="ghost" size="sm" disabled={update.isPending} onClick={reset}>
                {t("skills.meta.reset")}
              </Button>
            )}
            <Button variant="outline" size="sm" onClick={() => setPreviewOpen(true)}>
              <Eye className="size-4" />
              {t("skills.presentation.preview")}
            </Button>
            <SaveButton
              size="sm"
              pending={update.isPending}
              disabled={!dirty || !examplesValid}
              label={t("skills.meta.save")}
              onClick={save}
            />
          </div>
        </footer>
      </div>
      <Dialog open={coverOpen} onOpenChange={setCoverOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("skills.coverPanel")}</DialogTitle>
            <DialogDescription>{t("skills.cover.hint")}</DialogDescription>
          </DialogHeader>
          <CoverEditor detail={detail} />
        </DialogContent>
      </Dialog>
      <SkillImportDialog open={importOpen} onOpenChange={setImportOpen} replaceName={detail.name} />
      <SkillDeleteDialog
        name={confirmDelete ? detail.name : null}
        onOpenChange={setConfirmDelete}
        onDeleted={onDeleted}
      />
      <SkillPreviewDialog
        open={previewOpen}
        onOpenChange={setPreviewOpen}
        detail={preview}
        promptStrip={
          <div className="mt-6 space-y-3">
            {skillExamplePrompts(preview, language === "zh" ? "zh" : "en").map((prompt, index) => (
              <div key={index} className="bg-muted rounded-md p-4 text-sm">
                {prompt}
              </div>
            ))}
          </div>
        }
        renderContent={({ selectedFile, viewMode }) => (
          <SkillContent detail={preview} selectedFile={selectedFile} viewMode={viewMode} />
        )}
      />
    </div>
  );
}
/** One dropzone handles choosing, uploading and previewing the saved cover. */
function CoverEditor({ detail }: { detail: SkillDetail }) {
  const { t } = useTranslation("admin");
  const setCover = useSetSkillCover();
  const inputRef = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const [validationError, setValidationError] = useState<string | null>(null);
  const previewUrl = skillCoverUrl(setCover.data?.coverImageUrl || detail.coverImage);
  const acceptFile = (file?: File) => {
    if (!file || setCover.isPending) return;
    if (!["image/png", "image/jpeg", "image/webp", "image/gif"].includes(file.type) || file.size > 2 * 1024 * 1024) {
      setValidationError(t("skills.cover.invalid"));
      return;
    }
    setValidationError(null);
    setCover.mutate({ name: detail.name, file });
  };
  const error = validationError || (setCover.error instanceof Error ? setCover.error.message : null);
  return (
    <div className="space-y-3">
      <button
        type="button"
        disabled={setCover.isPending}
        aria-busy={setCover.isPending}
        onClick={() => inputRef.current?.click()}
        onDragOver={(event) => {
          event.preventDefault();
          if (!setCover.isPending) setDragging(true);
        }}
        onDragLeave={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragging(false);
        }}
        onDrop={(event) => {
          event.preventDefault();
          setDragging(false);
          acceptFile(event.dataTransfer.files[0]);
        }}
        className={cn(
          "flex min-h-72 w-full flex-col items-center justify-center gap-4 rounded-md border border-dashed p-6 transition-colors disabled:cursor-wait",
          dragging ? "border-primary bg-accent" : "border-input hover:bg-muted/40",
        )}
      >
        {previewUrl ? (
          <img
            src={previewUrl}
            alt={t("skills.coverPanel")}
            className="max-h-64 max-w-full rounded-sm object-contain"
          />
        ) : (
          <CloudUpload className="text-muted-foreground size-9" />
        )}
        <span className="text-muted-foreground flex items-center gap-2 text-sm" role="status">
          {setCover.isPending && <Loader2 className="size-4 animate-spin" />}
          {t(
            setCover.isPending
              ? "skills.cover.uploading"
              : previewUrl
                ? "skills.cover.replaceDrop"
                : "skills.cover.drop",
          )}
        </span>
      </button>
      <input
        ref={inputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp,image/gif"
        className="hidden"
        disabled={setCover.isPending}
        onChange={(event) => {
          acceptFile(event.target.files?.[0]);
          event.target.value = "";
        }}
      />
      {error && (
        <p role="alert" className="text-destructive text-xs">
          {error}
        </p>
      )}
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
