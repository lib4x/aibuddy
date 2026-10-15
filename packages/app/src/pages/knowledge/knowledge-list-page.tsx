import { useEffect, useMemo, useRef, useState } from "react";
import { FileText, Loader2, Plus, Search, Upload } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useSearchParams } from "react-router-dom";

import type { KnowledgeScope } from "@aibuddy/common";
import type { SearchDocsHit } from "@aibuddy/common/tools/knowledge.tool";

import { isProcessing } from "@/lib/knowledge";
import { formatRelativeTime } from "@/lib/relative-time";
import { cn } from "@/lib/utils";
import { CapabilityIcon } from "@/components/capability-icon";
import { KnowledgeFilterBar, useKnowledgeListFilters } from "@/components/knowledge/knowledge-filter-bar";
import { StatusBadge } from "@/components/knowledge/status-badge";
import { NavPanelHeader } from "@/components/layout/nav-panel-header";
import { PageBreadcrumb } from "@/components/layout/page-breadcrumb";
import { DEFAULT_PAGE_SIZE, Pagination } from "@/components/pagination";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { SaveButton } from "@/components/ui/save-button";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { Skeleton } from "@/components/ui/skeleton";
import { useKnowledgeDocuments, useKnowledgeSearch, useUploadKnowledgeDocument } from "@/hooks/queries/use-knowledge";
import { useDebouncedValue } from "@/hooks/use-debounced-value";

import { KnowledgeDetailPage } from "./knowledge-detail-page";

interface HitGroup {
  document: string;
  documentId: string;
  hits: SearchDocsHit[];
}

export function KnowledgeListPage() {
  const { t, i18n } = useTranslation("knowledge");
  const { t: ts } = useTranslation("settings");

  // Scope lives in the URL next to the other filters (`?scope=system`), so the view survives refresh.
  const [params, setParams] = useSearchParams();
  const scope: KnowledgeScope = params.get("scope") === "system" ? "system" : "personal";
  const setScope = (next: KnowledgeScope) =>
    setParams(
      (p) => {
        if (next === "system") p.set("scope", next);
        else p.delete("scope");
        p.delete("category"); // categories differ per scope — a carried-over one would match nothing
        return p;
      },
      { replace: true },
    );
  const { data: documents = [], isLoading, error, refetch } = useKnowledgeDocuments(scope);
  const filters = useKnowledgeListFilters(documents);
  const { shown } = filters;
  const uploadDoc = useUploadKnowledgeDocument();
  const listRef = useRef<HTMLDivElement>(null);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState<number>(DEFAULT_PAGE_SIZE);
  const current = Math.min(page, Math.max(1, Math.ceil(shown.length / pageSize)));
  useEffect(() => {
    setPage(1);
    listRef.current?.scrollTo({ top: 0 });
  }, [scope, filters.query, filters.status, filters.category]);

  const [showImport, setShowImport] = useState(false);
  const [activeDocumentId, setActiveDocumentId] = useState<string | null>(null);
  const [showRetrieval, setShowRetrieval] = useState(false);

  useEffect(() => {
    if (page !== current) setPage(current);
  }, [page, current]);
  const changePage = (next: number) => {
    setPage(next);
    listRef.current?.scrollTo({ top: 0 });
  };

  // Global "test retrieval" — grep across all visible ready docs (as the agent sees).
  const [query, setQuery] = useState("");
  const debounced = useDebouncedValue(query, 250);
  const searching = debounced.trim().length > 0;
  const {
    data: search,
    isFetching,
    error: searchError,
    refetch: retrySearch,
  } = useKnowledgeSearch(showRetrieval ? debounced : "");

  const groups = useMemo<HitGroup[]>(() => {
    if (!search) return [];
    const byDoc = new Map<string, HitGroup>();
    for (const hit of search.hits) {
      const g: HitGroup = byDoc.get(hit.documentId) ?? { document: hit.document, documentId: hit.documentId, hits: [] };
      g.hits.push(hit);
      byDoc.set(hit.documentId, g);
    }
    return [...byDoc.values()];
  }, [search]);

  return (
    <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
      <NavPanelHeader
        left={
          <div className="flex items-baseline gap-2.5">
            <PageBreadcrumb
              items={[{ label: ts("sidebar.title", "Settings"), href: "/settings" }, { label: t("page.title") }]}
            />
            {documents.length > 0 && (
              <span className="text-muted-foreground text-xs tabular-nums">
                {t("page.count", { count: documents.length })}
              </span>
            )}
          </div>
        }
      />
      <div ref={listRef} className="min-h-0 flex-1 overflow-y-auto p-4 sm:p-8">
        <div className="mx-auto max-w-6xl space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="relative w-full sm:w-72">
              <Search className="text-muted-foreground pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2" />
              <Input
                className="pl-9"
                value={filters.query}
                onChange={(e) => filters.setQuery(e.target.value)}
                placeholder={t("library.searchPlaceholder")}
                aria-label={t("library.searchPlaceholder")}
              />
            </div>
            <div className="flex gap-2">
              <Button variant="outline" onClick={() => setShowRetrieval(true)}>
                <Search className="size-4" />
                {t("layout.retrieve")}
              </Button>
              <Button variant="outline" onClick={() => setShowImport(true)}>
                <Plus className="size-4" />
                {t("page.import")}
              </Button>
            </div>
          </div>
          <KnowledgeFilterBar
            className="border-0 p-0 [&>div]:max-w-full [&>div]:overflow-x-auto"
            filters={filters}
            searchable={false}
            leading={
              <SegmentedControl
                value={scope}
                onChange={setScope}
                options={(["personal", "system"] as const).map((value) => ({ value, label: t(`scope.${value}`) }))}
              />
            }
          />
          {isLoading ? (
            <div className="grid gap-3 md:grid-cols-2">
              {Array.from({ length: 6 }, (_, i) => (
                <Skeleton key={i} className="h-40 rounded-xl" />
              ))}
            </div>
          ) : error ? (
            <div className="space-y-3 py-16 text-center" role="alert">
              <p className="text-destructive text-sm">{error.message}</p>
              <Button variant="outline" onClick={() => void refetch()}>
                {t("layout.retry")}
              </Button>
            </div>
          ) : !shown.length && documents.length ? (
            <div className="flex flex-col items-center gap-3 py-20 text-center">
              <p className="text-muted-foreground text-sm">{t("admin.emptyFiltered")}</p>
              <Button
                variant="outline"
                onClick={() =>
                  setParams(
                    (previous) => {
                      const next = new URLSearchParams(previous);
                      next.delete("q");
                      next.delete("status");
                      next.delete("category");
                      return next;
                    },
                    { replace: true },
                  )
                }
              >
                {t("listResetFilters")}
              </Button>
            </div>
          ) : !shown.length ? (
            <Empty className="py-16">
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <FileText className="size-6" />
                </EmptyMedia>
                <EmptyTitle>{t("page.empty")}</EmptyTitle>
                <EmptyDescription>{t("page.emptyHint")}</EmptyDescription>
              </EmptyHeader>
              <EmptyContent>
                <Button variant="outline" onClick={() => setShowImport(true)}>
                  <Plus className="size-4" />
                  {t("page.import")}
                </Button>
              </EmptyContent>
            </Empty>
          ) : (
            <div className="grid gap-3 md:grid-cols-2">
              {shown.slice((current - 1) * pageSize, current * pageSize).map((doc) => (
                <button
                  type="button"
                  key={doc.id}
                  onClick={() => setActiveDocumentId(doc.id)}
                  className="card hover:bg-muted/50 focus-visible:ring-ring flex h-full items-start gap-3 rounded-xl p-4 text-left transition-colors focus-visible:ring-2 focus-visible:outline-none"
                >
                  <CapabilityIcon>
                    <FileText className="size-5" />
                  </CapabilityIcon>
                  <span className="flex min-w-0 flex-1 flex-col self-stretch">
                    <span className="flex items-start justify-between gap-3">
                      <span
                        className="line-clamp-2 min-h-10 min-w-0 flex-1 text-sm leading-5 font-medium break-words"
                        title={doc.title}
                      >
                        {doc.title}
                      </span>
                      <span className="shrink-0 whitespace-nowrap">
                        <StatusBadge status={doc.status} processing={isProcessing(doc)} />
                      </span>
                    </span>
                    <span className="text-muted-foreground mt-1 line-clamp-2 min-h-10 text-sm leading-5 break-words">
                      {doc.summary || doc.source || t("table.noSummary")}
                    </span>
                    <span className="text-muted-foreground border-border/50 mt-3 flex min-h-6 flex-wrap items-center gap-x-3 gap-y-1 border-t pt-2 text-xs">
                      <span className="max-w-40 min-w-0 truncate" title={doc.category || t("library.uncategorized")}>
                        {doc.category || t("library.uncategorized")}
                      </span>
                      <span
                        className="ml-auto shrink-0 whitespace-nowrap"
                        title={new Date(doc.updatedAt).toLocaleString(i18n.language)}
                      >
                        {formatRelativeTime(doc.updatedAt, i18n.language)}
                      </span>
                    </span>
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
      {!isLoading && !error && (
        <footer className="bg-background shrink-0 border-t px-4 py-3 sm:px-8">
          <div className="mx-auto max-w-6xl">
            <Pagination
              page={current}
              pageSize={pageSize}
              total={shown.length}
              onPageChange={changePage}
              onPageSizeChange={(size) => {
                setPageSize(size);
                changePage(1);
              }}
            />
          </div>
        </footer>
      )}
      <Dialog open={showRetrieval && !activeDocumentId} onOpenChange={setShowRetrieval}>
        <DialogContent className="flex h-[90dvh] flex-col gap-3 overflow-hidden pb-3 sm:h-[80dvh] sm:max-w-4xl">
          <DialogHeader>
            <DialogTitle>{t("layout.retrieve")}</DialogTitle>
            <DialogDescription>{t("layout.retrievalScope")}</DialogDescription>
          </DialogHeader>
          <div className="relative shrink-0">
            <Search className="text-muted-foreground pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2" />
            <Input
              className="pl-9"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={t("page.searchPlaceholder")}
              aria-label={t("page.searchPlaceholder")}
            />
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto">
            {searchError ? (
              <div role="alert" className="space-y-3">
                <p className="text-destructive text-sm">{searchError.message}</p>
                <Button variant="outline" onClick={() => void retrySearch()}>
                  {t("layout.retry")}
                </Button>
              </div>
            ) : searching ? (
              <SearchResults
                groups={groups}
                loading={isFetching || query.trim() !== debounced.trim()}
                query={debounced}
                onSelect={setActiveDocumentId}
              />
            ) : (
              <p className="text-muted-foreground py-12 text-center text-sm">{t("page.mapNote")}</p>
            )}
          </div>
        </DialogContent>
      </Dialog>
      <Dialog
        open={Boolean(activeDocumentId)}
        onOpenChange={(open) => {
          if (!open) setActiveDocumentId(null);
        }}
      >
        <DialogContent
          showCloseButton={false}
          className="flex h-[90dvh] flex-col gap-3 overflow-hidden pb-3 sm:h-[80dvh] sm:max-w-5xl"
        >
          {activeDocumentId && (
            <KnowledgeDetailPage
              key={activeDocumentId}
              id={activeDocumentId}
              embedded
              onDeleted={() => setActiveDocumentId(null)}
            />
          )}
        </DialogContent>
      </Dialog>

      <ImportDialog
        open={showImport}
        defaultScope={scope}
        onOpenChange={setShowImport}
        isSubmitting={uploadDoc.isPending}
        onSubmit={async (file, title, uploadScope) => {
          await uploadDoc.mutateAsync({ file, title, scope: uploadScope });
          setShowImport(false);
        }}
      />
    </div>
  );
}

// ---------------------------------------------------------------------------

function SearchResults({
  groups,
  loading,
  query,
  onSelect,
}: {
  groups: HitGroup[];
  loading: boolean;
  query: string;
  onSelect: (id: string) => void;
}) {
  const { t } = useTranslation("knowledge");
  if (loading) {
    return (
      <div className="flex h-24 items-center justify-center">
        <Loader2 className="text-muted-foreground size-5 animate-spin" />
      </div>
    );
  }
  const total = groups.reduce((n, g) => n + g.hits.length, 0);
  if (total === 0) {
    return <p className="text-muted-foreground py-8 text-center text-sm">{t("page.searchNoHits", { query })}</p>;
  }
  return (
    <div className="space-y-6">
      <p className="text-muted-foreground text-xs">{t("page.searchCount", { count: total, docs: groups.length })}</p>
      {groups.map((g) => (
        <div key={g.documentId} className="space-y-1">
          <div className="mb-1.5 text-sm font-semibold tracking-tight">{g.document}</div>
          {g.hits.map((hit, i) => (
            <button
              key={`${hit.sectionAnchor}-${i}`}
              onClick={() => onSelect(hit.documentId)}
              className="hover:bg-muted/60 grid w-full grid-cols-[auto_1fr] items-baseline gap-3 rounded-lg px-3 py-2.5 text-left"
            >
              <span className="bg-muted text-foreground rounded px-1.5 py-0.5 font-mono text-xs">
                §{hit.sectionAnchor}
              </span>
              <span className="min-w-0">
                <span className="text-foreground/85 block text-sm leading-snug">{hit.text}</span>
                <span className="text-muted-foreground mt-0.5 block text-xs">{hit.sectionTitle}</span>
              </span>
            </button>
          ))}
        </div>
      ))}
    </div>
  );
}

function ImportDialog({
  open,
  defaultScope,
  onOpenChange,
  isSubmitting,
  onSubmit,
}: {
  open: boolean;
  defaultScope: KnowledgeScope;
  onOpenChange: (open: boolean) => void;
  isSubmitting: boolean;
  onSubmit: (file: File, title: string | undefined, scope: KnowledgeScope) => Promise<void>;
}) {
  const { t } = useTranslation("knowledge");
  const [docScope, setDocScope] = useState<KnowledgeScope>(defaultScope);
  const [title, setTitle] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setDocScope(defaultScope);
      setTitle("");
      setFile(null);
      setSubmitError(null);
    }
  }, [open, defaultScope]);

  const acceptFile = (picked: File | undefined) => {
    if (!picked || isSubmitting) return;
    setFile(picked);
    setTitle((current) => current || picked.name);
  };

  const reset = () => {
    setDocScope(defaultScope);
    setTitle("");
    setFile(null);
    setDragOver(false);
    setSubmitError(null);
  };

  const submit = () => {
    if (file) {
      setSubmitError(null);
      void onSubmit(file, title.trim() || undefined, docScope).catch((error: unknown) =>
        setSubmitError(error instanceof Error ? error.message : t("layout.failed")),
      );
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (isSubmitting) return;
        onOpenChange(next);
        if (!next) reset();
      }}
    >
      <DialogContent className="flex h-[90dvh] flex-col gap-3 overflow-hidden pb-3 sm:h-[80dvh] sm:max-w-4xl">
        <DialogHeader>
          <DialogTitle>{t("import.title")}</DialogTitle>
          <DialogDescription>{t("import.description")}</DialogDescription>
        </DialogHeader>

        <fieldset disabled={isSubmitting} className="min-h-0 min-w-0 flex-1 space-y-5 overflow-y-auto">
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-3">
              <Label className="text-muted-foreground">{t("import.scopeLabel")}</Label>
              <div className="bg-muted inline-flex shrink-0 gap-0.5 rounded-lg p-0.5">
                {(["personal", "system"] as const).map((s) => (
                  <button
                    key={s}
                    type="button"
                    onClick={() => setDocScope(s)}
                    className={cn(
                      "rounded-md px-3 py-1 text-sm font-medium transition",
                      docScope === s
                        ? "bg-card text-foreground shadow-sm"
                        : "text-muted-foreground hover:text-foreground",
                    )}
                  >
                    {t(`scope.${s}`)}
                  </button>
                ))}
              </div>
            </div>
            <p className="text-muted-foreground text-xs">{t(`import.scopeHint.${docScope}`)}</p>
          </div>

          <label
            onDragOver={(e) => {
              e.preventDefault();
              setDragOver(true);
            }}
            onDragLeave={() => setDragOver(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragOver(false);
              acceptFile(e.dataTransfer.files?.[0]);
            }}
            className={cn(
              "flex cursor-pointer flex-col items-center gap-2 rounded-lg border border-dashed px-4 py-8 text-center transition-colors",
              file
                ? "border-primary/40 bg-primary/5"
                : dragOver
                  ? "border-primary/50 bg-primary/5"
                  : "border-border hover:bg-muted/40",
            )}
          >
            <span
              className={cn(
                "bg-background flex size-9 items-center justify-center rounded-md border transition-colors",
                file ? "border-primary/30 text-foreground/70" : "border-border text-muted-foreground",
              )}
            >
              {file ? <FileText className="size-5" /> : <Upload className="size-5" />}
            </span>
            <span className={cn("font-medium", file ? "font-mono text-xs break-all" : "text-sm")}>
              {file ? file.name : t("import.filePick")}
            </span>
            <span className="text-muted-foreground text-xs">
              {file ? t("import.fileChosen") : t("import.fileHint")}
            </span>
            <input
              type="file"
              accept=".md,.markdown,.txt,.pdf,.png,.jpg,.jpeg"
              className="hidden"
              onChange={(e) => acceptFile(e.target.files?.[0])}
            />
          </label>

          <div className="space-y-1.5">
            <Label htmlFor="kb-file-title">{t("import.nameLabel")}</Label>
            <Input
              id="kb-file-title"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder={t("import.namePlaceholder")}
            />
          </div>

          {submitError && (
            <p role="alert" className="text-destructive text-sm">
              {submitError}
            </p>
          )}
        </fieldset>
        <DialogFooter className="shrink-0 border-t pt-3">
          <Button variant="outline" disabled={isSubmitting} onClick={() => onOpenChange(false)}>
            {t("actions.cancel")}
          </Button>
          <SaveButton
            disabled={!file}
            pending={isSubmitting}
            onClick={submit}
            label={t("import.submit")}
            icon={Upload}
          />
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
