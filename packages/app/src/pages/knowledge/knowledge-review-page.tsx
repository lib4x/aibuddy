import { useEffect, useMemo, useState } from "react";
import {
  ChevronLeft,
  ChevronRight,
  CircleCheck,
  CircleSlash,
  Eye,
  Loader2,
  Save,
  Send,
  SquarePen,
  TriangleAlert,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { toast } from "sonner";

import type { KnowledgeDocument, KnowledgeDocumentMeta } from "@aibuddy/common";

import { countTables, isReviewable, replacePage, splitPages } from "@/lib/knowledge";
import { cn } from "@/lib/utils";
import { MessageResponse } from "@/components/ai-elements/message";
import { SourcePageViewer } from "@/components/knowledge/source-page-viewer";
import { StatusBadge } from "@/components/knowledge/status-badge";
import { NavPanelHeader } from "@/components/layout/nav-panel-header";
import { PageBreadcrumb } from "@/components/layout/page-breadcrumb";
import { PanelCard } from "@/components/layout/panel-card";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { SaveButton } from "@/components/ui/save-button";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import {
  useKnowledgeDocument,
  useKnowledgeRevisions,
  usePublishKnowledgeDocument,
  useReviewKnowledgeDocument,
} from "@/hooks/queries/use-knowledge";

interface MetaDraft {
  docNumber: string;
  revision: string;
  effectiveDate: string;
  category: string;
  summary: string;
}

function draftFrom(doc: KnowledgeDocument): MetaDraft {
  return {
    docNumber: doc.docNumber ?? "",
    revision: doc.revision ?? "",
    effectiveDate: doc.effectiveDate ?? "",
    category: doc.category ?? "",
    summary: doc.summary ?? "",
  };
}

/** Controlled-document rule, mirrored from the service: a numbered doc needs revision + effective date. */
function missingMetaFields(meta: MetaDraft): (keyof MetaDraft)[] {
  if (!meta.docNumber.trim()) return [];
  return (["revision", "effectiveDate"] as const).filter((k) => !meta[k].trim());
}

/**
 * Review workbench — the human gate between conversion and the agent. The original
 * page sits beside its converted Markdown, page by page; the inspector carries the
 * checklist (table pages, heading levels, document control) and the controlled
 * metadata. Publishing a numbered document supersedes its current revision, so the
 * confirm dialog names exactly which revision goes away.
 */
export function KnowledgeReviewPage({ id }: { id: string }) {
  const { t } = useTranslation("knowledge");
  const navigate = useNavigate();
  const { data: doc, isLoading } = useKnowledgeDocument(id);
  const review = useReviewKnowledgeDocument();
  const publish = usePublishKnowledgeDocument();

  const [markdown, setMarkdown] = useState("");
  const [meta, setMeta] = useState<MetaDraft>({
    docNumber: "",
    revision: "",
    effectiveDate: "",
    category: "",
    summary: "",
  });
  const [pageIndex, setPageIndex] = useState(0);
  const [editing, setEditing] = useState(false);
  const [checkedPages, setCheckedPages] = useState<Set<number>>(new Set());
  const [showErrors, setShowErrors] = useState(false);
  const [confirming, setConfirming] = useState(false);

  // Seed the buffers once per document (not on every poll-refetch — that would drop edits).
  const [seededId, setSeededId] = useState<string | null>(null);
  useEffect(() => {
    if (doc && seededId !== doc.id) {
      setMarkdown(doc.markdown);
      setMeta(draftFrom(doc));
      setSeededId(doc.id);
    }
  }, [doc, seededId]);

  const pages = useMemo(() => {
    const split = splitPages(markdown);
    return split.length ? split : [{ page: null, markdown }];
  }, [markdown]);
  const current = pages[Math.min(pageIndex, pages.length - 1)];
  const tablePages = useMemo(
    () => pages.filter((p) => p.page !== null && countTables(p.markdown) > 0).map((p) => p.page as number),
    [pages],
  );
  const uncheckedTablePages = tablePages.filter((p) => !checkedPages.has(p));
  const missing = missingMetaFields(meta);

  const { data: revisions = [] } = useKnowledgeRevisions(id, Boolean(doc?.docNumber));
  const currentRevision = revisions.find((r) => r.id !== id && r.status === "ready") ?? null;

  if (isLoading || !doc) {
    return (
      <div className="flex flex-1 items-center justify-center">
        <Loader2 className="text-muted-foreground size-6 animate-spin" />
      </div>
    );
  }

  const reviewable = isReviewable(doc.status);
  const dirtyMarkdown = markdown !== doc.markdown;
  const dirtyMeta = JSON.stringify(meta) !== JSON.stringify(draftFrom(doc));
  const saving = review.isPending;
  const checklistDone =
    tablePages.length - uncheckedTablePages.length + (doc.outline.length > 0 ? 1 : 0) + (missing.length ? 0 : 1);
  const checklistTotal = tablePages.length + 2;

  const metaPatch = (): KnowledgeDocumentMeta & { summary?: string } => ({
    docNumber: meta.docNumber.trim() || null,
    revision: meta.revision.trim() || null,
    effectiveDate: meta.effectiveDate || null,
    category: meta.category.trim() || null,
    summary: meta.summary.trim() || undefined,
  });

  const save = async () => {
    await review.mutateAsync({ id, input: { ...metaPatch(), markdown: dirtyMarkdown ? markdown : undefined } });
    toast.success(t("review.saved"));
  };

  const startPublish = async () => {
    if (missing.length) {
      setShowErrors(true);
      document.getElementById(`kb-review-${missing[0]}`)?.focus();
      return;
    }
    if (dirtyMarkdown || dirtyMeta) await save();
    setConfirming(true);
  };

  const confirmPublish = async () => {
    const result = await publish.mutateAsync(id);
    setConfirming(false);
    toast.success(
      result.supersededIds.length
        ? t("review.publishedSuperseded", { count: result.supersededIds.length })
        : t("review.published"),
    );
    navigate(`/admin/knowledge/${id}?tab=versions`);
  };

  const reject = async () => {
    await review.mutateAsync({ id, input: { status: "rejected" } });
    navigate("/admin/knowledge");
  };

  const goPage = (i: number) => {
    setPageIndex(Math.max(0, Math.min(pages.length - 1, i)));
    setEditing(false);
  };

  const fieldLabel = (k: keyof MetaDraft) => t(`review.${k}`);
  const pageLabel =
    current.page !== null
      ? t("review.page", { page: current.page, total: doc.conversion?.pageCount ?? pages.length })
      : null;
  const currentTables = countTables(current.markdown);

  return (
    <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
      <NavPanelHeader
        left={
          <div className="flex min-w-0 items-center gap-2.5">
            <PageBreadcrumb items={[{ label: t("admin.title"), href: "/admin/knowledge" }, { label: doc.title }]} />
            <StatusBadge status={doc.status} />
          </div>
        }
        right={
          reviewable ? (
            <div className="flex items-center gap-2">
              <span className="text-muted-foreground mr-1 text-xs tabular-nums">
                {t("review.progress", { done: checklistDone, total: checklistTotal })}
              </span>
              <Button
                variant="ghost"
                size="sm"
                className="text-muted-foreground"
                disabled={saving}
                onClick={() => void reject()}
              >
                <CircleSlash className="size-4" />
                {t("detail.reject")}
              </Button>
              <Button
                variant="outline"
                size="sm"
                disabled={saving || (!dirtyMarkdown && !dirtyMeta)}
                onClick={() => void save()}
              >
                <Save className="size-4" />
                {t("detail.save")}
              </Button>
              <SaveButton
                size="sm"
                pending={saving && !confirming}
                icon={Send}
                label={t("detail.publish")}
                onClick={() => void startPublish()}
              />
            </div>
          ) : null
        }
      />

      <PanelCard>
        {/* page rail */}
        {pages.length > 1 && (
          <aside className="bg-well/60 flex w-24 shrink-0 flex-col border-r">
            <div className="text-muted-foreground flex h-10 shrink-0 items-center justify-center border-b text-xs tabular-nums">
              {t("library.pages", { count: doc.conversion?.pageCount ?? pages.length })}
            </div>
            <div className="flex flex-col gap-2.5 overflow-y-auto px-3 py-3">
              {pages.map((p, i) => {
                const hasTables = p.page !== null && tablePages.includes(p.page);
                const pending = hasTables && !checkedPages.has(p.page as number);
                return (
                  <button
                    key={p.page ?? "intro"}
                    type="button"
                    onClick={() => goPage(i)}
                    aria-label={p.page !== null ? t("review.page", { page: p.page, total: pages.length }) : undefined}
                    className="group flex flex-col items-center gap-1"
                  >
                    <span
                      className={cn(
                        "bg-background relative flex h-20 w-16 flex-col gap-1.5 rounded-sm border px-2 py-2.5",
                        i === pageIndex
                          ? "ring-foreground ring-offset-background ring-2 ring-offset-1"
                          : "group-hover:border-foreground/40",
                      )}
                    >
                      <span className="bg-border h-1 w-3/4 rounded-full" />
                      <span className="bg-border h-1 rounded-full" />
                      <span className="bg-border h-1 w-5/6 rounded-full" />
                      {hasTables && <span className="bg-border h-3 rounded-sm" />}
                      <span
                        className={cn(
                          "absolute top-1 right-1 size-2 rounded-full",
                          pending ? "bg-warning" : hasTables ? "bg-success" : "bg-border",
                        )}
                      />
                    </span>
                    <span
                      className={cn(
                        "text-2xs tabular-nums",
                        i === pageIndex ? "text-foreground font-medium" : "text-muted-foreground",
                      )}
                    >
                      {p.page ?? "—"}
                    </span>
                  </button>
                );
              })}
            </div>
          </aside>
        )}

        {/* original */}
        <section className="flex min-w-0 flex-1 flex-col border-r">
          <div className="flex h-10 shrink-0 items-center justify-between gap-2 border-b px-3">
            <div className="flex items-center gap-1">
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={t("review.prev")}
                disabled={pageIndex === 0}
                onClick={() => goPage(pageIndex - 1)}
              >
                <ChevronLeft className="size-4" />
              </Button>
              <span className="text-sm tabular-nums">{pageLabel ?? t("review.source")}</span>
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={t("review.next")}
                disabled={pageIndex >= pages.length - 1}
                onClick={() => goPage(pageIndex + 1)}
              >
                <ChevronRight className="size-4" />
              </Button>
            </div>
            {doc.conversion?.engine && (
              <span className="text-muted-foreground text-xs">
                {t("review.engine", { engine: doc.conversion.engine })}
              </span>
            )}
          </div>
          <div className="bg-well min-h-0 flex-1">
            <SourcePageViewer documentId={doc.id} file={doc.originalFile} page={current.page ?? 1} />
          </div>
        </section>

        {/* converted */}
        <section className="flex min-w-0 flex-1 flex-col">
          <div className="flex h-10 shrink-0 items-center justify-between gap-2 border-b px-3">
            <Tabs value={editing ? "edit" : "preview"} onValueChange={(v) => setEditing(v === "edit")}>
              <TabsList>
                <TabsTrigger value="preview">
                  <Eye className="size-3.5" />
                  {t("review.preview")}
                </TabsTrigger>
                <TabsTrigger value="edit" disabled={!reviewable}>
                  <SquarePen className="size-3.5" />
                  {t("review.editPage")}
                </TabsTrigger>
              </TabsList>
            </Tabs>
            <span className="text-muted-foreground text-xs">{t("review.syncHint")}</span>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto px-6 py-5">
            {currentTables > 0 && current.page !== null && (
              <div
                className={cn(
                  "mb-4 flex items-center gap-2 rounded-lg px-3 py-2.5 text-xs",
                  checkedPages.has(current.page)
                    ? "bg-muted text-muted-foreground"
                    : "bg-amber-500/10 text-amber-700 dark:text-amber-300",
                )}
              >
                {checkedPages.has(current.page) ? (
                  <CircleCheck className="text-success size-3.5 shrink-0" />
                ) : (
                  <TriangleAlert className="size-3.5 shrink-0" />
                )}
                <span className="flex-1">{t("review.tablesPage", { count: currentTables })}</span>
                {!checkedPages.has(current.page) && (
                  <Button
                    variant="outline"
                    size="xs"
                    onClick={() => setCheckedPages((s) => new Set(s).add(current.page as number))}
                  >
                    <CircleCheck />
                    {t("review.markChecked")}
                  </Button>
                )}
              </div>
            )}
            {editing ? (
              <Textarea
                aria-label={t("detail.markdownLabel")}
                value={current.markdown}
                onChange={(e) =>
                  setMarkdown((md) =>
                    current.page === null ? e.target.value : replacePage(md, current.page, e.target.value),
                  )
                }
                className="min-h-[60vh] font-mono text-xs leading-relaxed"
              />
            ) : (
              <div className="font-prose text-sm leading-7">
                <MessageResponse>{current.markdown}</MessageResponse>
              </div>
            )}
          </div>
        </section>

        {/* inspector */}
        <aside className="flex w-72 shrink-0 flex-col overflow-y-auto border-l">
          <div className="flex flex-col gap-6 p-4">
            <InspectorSection title={t("review.checklist.title")}>
              <ChecklistRow
                done={uncheckedTablePages.length === 0}
                label={t("review.checklist.tables")}
                value={`${tablePages.length - uncheckedTablePages.length} / ${tablePages.length}`}
                onClick={() => {
                  const next = pages.findIndex((p) => p.page !== null && uncheckedTablePages.includes(p.page));
                  if (next >= 0) goPage(next);
                }}
              />
              <ChecklistRow
                done={doc.outline.length > 0}
                label={t("review.checklist.headings")}
                value={doc.outline.length > 0 ? t("review.complete") : "0"}
              />
              <ChecklistRow
                done={missing.length === 0}
                label={t("review.checklist.meta")}
                value={missing.length ? t("review.missing", { field: fieldLabel(missing[0]) }) : t("review.complete")}
                onClick={() => missing.length && document.getElementById(`kb-review-${missing[0]}`)?.focus()}
              />
            </InspectorSection>

            <InspectorSection title={t("review.outline")}>
              {doc.outline.length === 0 ? (
                <p className="text-muted-foreground text-xs leading-relaxed">{t("review.noHeadings")}</p>
              ) : (
                <>
                  <nav className="flex flex-col gap-0.5 text-sm">
                    {doc.outline.map((s) => (
                      <div
                        key={s.anchor}
                        className="flex h-8 items-center justify-between gap-2 rounded-md px-2"
                        style={{ paddingLeft: 8 + Math.max(0, s.level - 2) * 12 }}
                      >
                        <span className="text-foreground/85 min-w-0 flex-1 truncate">{s.title}</span>
                        <span className="text-muted-foreground text-2xs rounded-sm border px-1 font-mono">
                          H{s.level}
                        </span>
                      </div>
                    ))}
                  </nav>
                  {doc.originalFile && <p className="text-muted-foreground text-xs">{t("review.headingsInferred")}</p>}
                </>
              )}
            </InspectorSection>

            <InspectorSection title={t("review.metaTitle")}>
              <div className="grid gap-1.5">
                <Label htmlFor="kb-review-docNumber">{t("review.docNumber")}</Label>
                <Input
                  id="kb-review-docNumber"
                  className="font-mono"
                  value={meta.docNumber}
                  maxLength={64}
                  disabled={!reviewable}
                  onChange={(e) => setMeta((m) => ({ ...m, docNumber: e.target.value }))}
                />
                <p className="text-muted-foreground text-xs">{t("review.docNumberHint")}</p>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <MetaField
                  id="revision"
                  label={t("review.revision")}
                  error={
                    showErrors && missing.includes("revision")
                      ? t("review.required", { field: t("review.revision") })
                      : null
                  }
                >
                  <Input
                    id="kb-review-revision"
                    className="font-mono"
                    value={meta.revision}
                    maxLength={32}
                    disabled={!reviewable}
                    aria-invalid={showErrors && missing.includes("revision")}
                    onChange={(e) => setMeta((m) => ({ ...m, revision: e.target.value }))}
                  />
                </MetaField>
                <MetaField
                  id="effectiveDate"
                  label={t("review.effectiveDate")}
                  error={
                    showErrors && missing.includes("effectiveDate")
                      ? t("review.required", { field: t("review.effectiveDate") })
                      : null
                  }
                >
                  <Input
                    id="kb-review-effectiveDate"
                    type="date"
                    className="tabular-nums"
                    value={meta.effectiveDate}
                    disabled={!reviewable}
                    aria-invalid={showErrors && missing.includes("effectiveDate")}
                    onChange={(e) => setMeta((m) => ({ ...m, effectiveDate: e.target.value }))}
                  />
                </MetaField>
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor="kb-review-category">{t("review.category")}</Label>
                <Input
                  id="kb-review-category"
                  value={meta.category}
                  maxLength={64}
                  disabled={!reviewable}
                  onChange={(e) => setMeta((m) => ({ ...m, category: e.target.value }))}
                />
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor="kb-review-summary">{t("review.summary")}</Label>
                <Textarea
                  id="kb-review-summary"
                  value={meta.summary}
                  disabled={!reviewable}
                  className="min-h-20 text-sm leading-relaxed"
                  onChange={(e) => setMeta((m) => ({ ...m, summary: e.target.value }))}
                />
                <p className="text-muted-foreground text-xs">{t("review.summaryHint")}</p>
              </div>
            </InspectorSection>
          </div>
        </aside>
      </PanelCard>

      <Dialog open={confirming} onOpenChange={(open) => !publish.isPending && setConfirming(open)}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>
              {t("review.publishTitle", {
                name: [meta.docNumber, meta.revision].filter(Boolean).join(" ") || doc.title,
              })}
            </DialogTitle>
            <DialogDescription className="leading-relaxed">
              {currentRevision
                ? t("review.supersede", {
                    revision: currentRevision.revision ?? "—",
                    date: currentRevision.effectiveDate ?? "—",
                  })
                : t("review.publishPlain")}
            </DialogDescription>
          </DialogHeader>
          {meta.docNumber && (
            <dl className="grid grid-cols-3 overflow-hidden rounded-lg border text-sm">
              <div className="flex flex-col gap-0.5 border-r px-3 py-2.5">
                <dt className="text-muted-foreground text-xs">{t("review.newRevision")}</dt>
                <dd className="font-mono">{meta.revision}</dd>
              </div>
              <div className="flex flex-col gap-0.5 border-r px-3 py-2.5">
                <dt className="text-muted-foreground text-xs">{t("review.effectiveDate")}</dt>
                <dd className="tabular-nums">{meta.effectiveDate}</dd>
              </div>
              <div className="flex flex-col gap-0.5 px-3 py-2.5">
                <dt className="text-muted-foreground text-xs">{t("review.willSupersede")}</dt>
                <dd className="font-mono">{currentRevision?.revision ?? "—"}</dd>
              </div>
            </dl>
          )}
          {uncheckedTablePages.length > 0 && (
            <div className="flex items-start gap-2 rounded-lg bg-amber-500/10 px-3 py-2.5 text-xs text-amber-700 dark:text-amber-300">
              <TriangleAlert className="mt-px size-3.5 shrink-0" />
              <span>
                {t("review.unchecked", {
                  count: uncheckedTablePages.length,
                  pages: uncheckedTablePages.slice(0, 8).join("、"),
                })}
              </span>
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" disabled={publish.isPending} onClick={() => setConfirming(false)}>
              {t("review.back")}
            </Button>
            <SaveButton
              pending={publish.isPending}
              icon={Send}
              label={
                currentRevision
                  ? t("review.confirmSupersede", { revision: currentRevision.revision ?? "" })
                  : t("review.confirm")
              }
              onClick={() => void confirmPublish()}
            />
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function InspectorSection({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="flex flex-col gap-3">
      <h3 className="text-muted-foreground/60 text-xs font-semibold tracking-wider uppercase">{title}</h3>
      {children}
    </section>
  );
}

function ChecklistRow({
  done,
  label,
  value,
  onClick,
}: {
  done: boolean;
  label: string;
  value: string;
  onClick?: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        "hover:bg-accent/50 flex h-9 items-center justify-between gap-2 rounded-md border px-3 text-sm transition-colors",
        done && "text-muted-foreground",
      )}
    >
      <span className="inline-flex items-center gap-2">
        {done ? (
          <CircleCheck className="text-success size-4" />
        ) : (
          <span className="border-muted-foreground/40 size-4 rounded-full border-2" />
        )}
        {label}
      </span>
      <span className={cn("text-xs tabular-nums", !done && "text-amber-600 dark:text-amber-400")}>{value}</span>
    </button>
  );
}

function MetaField({
  id,
  label,
  error,
  children,
}: {
  id: string;
  label: string;
  error: string | null;
  children: React.ReactNode;
}) {
  return (
    <div className="grid content-start gap-1.5">
      <Label htmlFor={`kb-review-${id}`}>{label}</Label>
      {children}
      {error && <p className="text-destructive text-xs">{error}</p>}
    </div>
  );
}
