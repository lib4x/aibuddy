import { useMemo, useState } from "react";
import {
  ChevronRight,
  CircleSlash,
  FileText,
  Library,
  ListChecks,
  Loader2,
  RefreshCw,
  Send,
  TriangleAlert,
  Upload,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";

import type { KnowledgeDocument, KnowledgeDocumentStatus, KnowledgeReviewStatus } from "@aibuddy/common";
import { FileTypeTile } from "@aibuddy/app/components/knowledge/file-type-tile";
import { StatusBadge } from "@aibuddy/app/components/knowledge/status-badge";
import { KnowledgeUploadDialog } from "@aibuddy/app/components/knowledge/upload-dialog";
import { NavPanelHeader } from "@aibuddy/app/components/layout/nav-panel-header";
import { RailGroup, RailItem } from "@aibuddy/app/components/layout/nav-rail";
import { PanelCard } from "@aibuddy/app/components/layout/panel-card";
import { Button } from "@aibuddy/app/components/ui/button";
import { ScrollArea } from "@aibuddy/app/components/ui/scroll-area";
import {
  useAllKnowledgeDocuments,
  useRetryKnowledgeConversion,
  useReviewKnowledgeDocument,
} from "@aibuddy/app/hooks/queries/use-knowledge";
import { isProcessing, isReviewable, KNOWLEDGE_STATUSES, statusCounts } from "@aibuddy/app/lib/knowledge";
import { cn } from "@aibuddy/app/lib/utils";

type Filter = "all" | KnowledgeDocumentStatus;
const STATUS_FILTERS: Filter[] = ["all", ...KNOWLEDGE_STATUSES];
/** Category filter: a category name, every document, or the ones without a category. */
const ALL = "__all__";
const NONE = "__none__";

/** Filename the type tile keys off — the original for converted docs, else the source / a Markdown default. */
function displayFilename(doc: KnowledgeDocument): string {
  return doc.originalFile?.filename ?? doc.source ?? "document.md";
}

/**
 * Admin console for the knowledge base — every document across all owners and
 * scopes. Rails filter by status and category; rows carry document control
 * (number · revision · effective date) and conversion state. A pending document
 * opens the review workbench; numbered documents publish only from there, so the
 * supersede of their current revision is always confirmed.
 */
export function KnowledgeAdminPage() {
  const { t } = useTranslation("knowledge");
  const navigate = useNavigate();
  const { data: documents = [], isLoading } = useAllKnowledgeDocuments();
  const reviewDoc = useReviewKnowledgeDocument();
  const retry = useRetryKnowledgeConversion();

  const [filter, setFilter] = useState<Filter>("all");
  const [category, setCategory] = useState<string>(ALL);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [showUpload, setShowUpload] = useState(false);

  const counts = useMemo(() => statusCounts(documents), [documents]);
  const categories = useMemo(() => {
    const byName = new Map<string, number>();
    for (const d of documents) if (d.category) byName.set(d.category, (byName.get(d.category) ?? 0) + 1);
    return [...byName.entries()].sort((a, b) => b[1] - a[1]);
  }, [documents]);
  const uncategorized = documents.filter((d) => !d.category).length;

  const shown = documents.filter(
    (d) =>
      (filter === "all" || d.status === filter) &&
      (category === ALL || (category === NONE ? !d.category : d.category === category)),
  );

  const run = async (id: string, action: () => Promise<unknown>) => {
    setBusyId(id);
    try {
      await action();
    } finally {
      setBusyId(null);
    }
  };
  const setStatus = (id: string, status: KnowledgeReviewStatus) =>
    run(id, () => reviewDoc.mutateAsync({ id, input: { status } }));

  const openDoc = (doc: KnowledgeDocument) =>
    navigate(doc.status === "pending" ? `/admin/knowledge/${doc.id}/review` : `/admin/knowledge/${doc.id}`);

  return (
    <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
      <NavPanelHeader
        left={
          <div className="flex items-center gap-2.5">
            <Library className="text-muted-foreground size-4" />
            <h1 className="text-sm font-semibold">{t("admin.title")}</h1>
            {documents.length > 0 && (
              <span className="text-muted-foreground text-xs tabular-nums">
                {t("page.count", { count: documents.length })}
              </span>
            )}
          </div>
        }
        right={
          <Button size="sm" onClick={() => setShowUpload(true)}>
            <Upload className="size-4" />
            {t("upload.title")}
          </Button>
        }
      />

      <PanelCard>
        <aside className="border-border/70 w-60 shrink-0 overflow-y-auto border-r px-3 py-6">
          <div className="flex flex-col gap-4">
            <RailGroup label={t("table.status")}>
              {STATUS_FILTERS.map((s) => (
                <RailItem
                  key={s}
                  active={filter === s}
                  trailing={<span className="text-muted-foreground/50 text-xs tabular-nums">{counts[s]}</span>}
                  onClick={() => setFilter(s)}
                >
                  {s === "all" ? t("admin.all") : t(`status.${s}`)}
                </RailItem>
              ))}
            </RailGroup>
            {categories.length > 0 && (
              <RailGroup label={t("library.categories")}>
                <RailItem
                  active={category === ALL}
                  trailing={<span className="text-muted-foreground/50 text-xs tabular-nums">{documents.length}</span>}
                  onClick={() => setCategory(ALL)}
                >
                  {t("library.allCategories")}
                </RailItem>
                {categories.map(([name, n]) => (
                  <RailItem
                    key={name}
                    active={category === name}
                    trailing={<span className="text-muted-foreground/50 text-xs tabular-nums">{n}</span>}
                    onClick={() => setCategory(name)}
                  >
                    {name}
                  </RailItem>
                ))}
                {uncategorized > 0 && (
                  <RailItem
                    active={category === NONE}
                    trailing={<span className="text-muted-foreground/50 text-xs tabular-nums">{uncategorized}</span>}
                    onClick={() => setCategory(NONE)}
                  >
                    {t("library.uncategorized")}
                  </RailItem>
                )}
              </RailGroup>
            )}
          </div>
        </aside>

        {/* [&…>div]:!block — bind the Radix viewport (a content-sized `display:table` box) to the
            viewport width so rows' `truncate` yields "…" instead of overflowing and being clipped
            by the card. Same fix as the settings list; see comment there. */}
        <ScrollArea className="min-w-0 flex-1 [&>[data-slot=scroll-area-viewport]>div]:!block">
          <div className="px-8 py-8">
            <div className="mx-auto w-full max-w-4xl space-y-5">
              <p className="text-muted-foreground text-sm">{t("admin.subtitle")}</p>

              {filter === "all" && (counts.pending > 0 || counts.failed > 0) && (
                <div className="bg-muted/50 flex items-center gap-3 rounded-xl px-4 py-3 text-sm">
                  <TriangleAlert className="size-4 shrink-0 text-amber-600 dark:text-amber-400" />
                  <span className="flex-1">
                    {t("library.attention", { pending: counts.pending, failed: counts.failed })}
                  </span>
                  {counts.pending > 0 && (
                    <Button variant="ghost" size="xs" onClick={() => setFilter("pending")}>
                      {t("library.viewPending")}
                      <ChevronRight />
                    </Button>
                  )}
                </div>
              )}

              {isLoading ? (
                <div className="flex h-40 items-center justify-center">
                  <Loader2 className="text-muted-foreground size-6 animate-spin" />
                </div>
              ) : shown.length === 0 ? (
                <div className="border-border/60 text-muted-foreground flex flex-col items-center gap-2 rounded-xl border border-dashed py-16 text-sm">
                  <FileText className="size-6 opacity-60" />
                  {filter === "all" && category === ALL ? t("admin.empty") : t("admin.emptyFiltered")}
                </div>
              ) : (
                <ul className="-mx-3">
                  {shown.map((doc) => (
                    <DocumentRow
                      key={doc.id}
                      doc={doc}
                      busy={busyId === doc.id}
                      onOpen={() => openDoc(doc)}
                      onReview={() => navigate(`/admin/knowledge/${doc.id}/review`)}
                      onPublish={() => void setStatus(doc.id, "ready")}
                      onReject={() => void setStatus(doc.id, "rejected")}
                      onRetry={() => void run(doc.id, () => retry.mutateAsync(doc.id))}
                    />
                  ))}
                </ul>
              )}
            </div>
          </div>
        </ScrollArea>
      </PanelCard>

      <KnowledgeUploadDialog
        open={showUpload}
        onOpenChange={setShowUpload}
        scope="system"
        categories={categories.map(([name]) => name)}
      />
    </div>
  );
}

function DocumentRow({
  doc,
  busy,
  onOpen,
  onReview,
  onPublish,
  onReject,
  onRetry,
}: {
  doc: KnowledgeDocument;
  busy: boolean;
  onOpen: () => void;
  onReview: () => void;
  onPublish: () => void;
  onReject: () => void;
  onRetry: () => void;
}) {
  const { t } = useTranslation("knowledge");
  const processing = isProcessing(doc);
  const pageCount = doc.conversion?.pageCount;

  const subline =
    doc.status === "failed" ? (
      <span className="text-destructive">{doc.conversion?.error ?? t("status.failed")}</span>
    ) : doc.status === "converting" ? (
      t("library.recognizing")
    ) : doc.status === "superseded" ? (
      t("library.superseded")
    ) : (
      doc.summary || doc.source || t("table.noSummary")
    );

  const meta: React.ReactNode[] = [
    <StatusBadge key="status" status={doc.status} processing={processing} />,
    doc.docNumber && (
      <span key="no" className="font-mono">
        {doc.docNumber}
      </span>
    ),
    doc.revision && (
      <span key="rev" className="font-mono">
        {doc.revision}
      </span>
    ),
    doc.category && <span key="cat">{doc.category}</span>,
    <span key="scope">{t(`scope.${doc.scope}`)}</span>,
    pageCount ? (
      <span key="pages" className="tabular-nums">
        {t("library.pages", { count: pageCount })}
      </span>
    ) : null,
    doc.effectiveDate && (
      <span key="eff" className="tabular-nums">
        {t("library.effective", { date: doc.effectiveDate })}
      </span>
    ),
    <span key="updated">{new Date(doc.updatedAt).toLocaleDateString()}</span>,
  ].filter(Boolean);

  return (
    <li
      onClick={onOpen}
      className="group border-border/60 hover:bg-muted/40 flex cursor-pointer items-center gap-3.5 border-b px-3 py-3 transition-colors last:border-b-0"
    >
      <FileTypeTile filename={displayFilename(doc)} />
      <div className="min-w-0 flex-1">
        <div
          className={cn(
            "truncate text-sm font-semibold tracking-tight",
            doc.status === "superseded" && "text-muted-foreground",
          )}
        >
          {doc.title}
        </div>
        <div className="text-muted-foreground mt-0.5 truncate text-xs">{subline}</div>
        <div className="text-muted-foreground/70 mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
          {meta.flatMap((node, i) =>
            i === 0
              ? [node]
              : [
                  <span key={`sep-${i}`} className="text-border">
                    ·
                  </span>,
                  node,
                ],
          )}
        </div>
      </div>
      <div className="flex shrink-0 items-center gap-1" onClick={(e) => e.stopPropagation()}>
        {busy ? (
          <Loader2 className="text-muted-foreground size-4 animate-spin" />
        ) : doc.status === "failed" ? (
          <Button variant="outline" size="xs" onClick={onRetry}>
            <RefreshCw />
            {t("library.retry")}
          </Button>
        ) : isReviewable(doc.status) ? (
          <>
            {doc.status !== "ready" &&
              // Numbered documents publish only from the workbench (their supersede is confirmed there).
              (doc.docNumber || doc.originalFile ? (
                <Button variant="ghost" size="sm" className="h-7" onClick={onReview}>
                  <ListChecks className="size-3.5" />
                  {t("admin.review")}
                </Button>
              ) : (
                <Button
                  variant="ghost"
                  size="sm"
                  className="h-7 text-green-600 hover:text-green-600 dark:text-green-400"
                  disabled={processing}
                  onClick={onPublish}
                >
                  <Send className="size-3.5" />
                  {t("detail.publish")}
                </Button>
              ))}
            {doc.status !== "rejected" && (
              <Button
                variant="ghost"
                size="icon"
                className="text-muted-foreground hover:text-destructive size-7"
                aria-label={t("detail.reject")}
                title={t("detail.reject")}
                onClick={onReject}
              >
                <CircleSlash className="size-3.5" />
              </Button>
            )}
          </>
        ) : null}
        <ChevronRight className="text-muted-foreground/40 group-hover:text-muted-foreground size-4 shrink-0" />
      </div>
    </li>
  );
}
