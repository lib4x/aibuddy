import { useEffect, useMemo, useState } from "react";
import { ChevronRight, FileText, Loader2, Plus, Search, Trash2, Upload } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";

import type { KnowledgeDocument, KnowledgeDocumentStatus, KnowledgeScope } from "@aibuddy/common";
import type { SearchDocsHit } from "@aibuddy/common/tools/knowledge.tool";

import { formatTokens, isProcessing, statusCounts } from "@/lib/knowledge";
import { cn } from "@/lib/utils";
import { NavPanelHeader } from "@/components/layout/nav-panel-header";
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
import { ScrollArea } from "@/components/ui/scroll-area";
import {
  useKnowledgeDocuments,
  useKnowledgeSearch,
  useRemoveKnowledgeDocument,
  useUploadKnowledgeDocument,
} from "@/hooks/queries/use-knowledge";
import { useDebouncedValue } from "@/hooks/use-debounced-value";

type StatusFilter = "all" | KnowledgeDocumentStatus;
const STATUS_FILTERS: StatusFilter[] = ["all", "pending", "ready", "rejected"];

interface HitGroup {
  document: string;
  documentId: string;
  hits: SearchDocsHit[];
}

export function KnowledgeListPage() {
  const { t } = useTranslation("knowledge");
  const navigate = useNavigate();

  const [scope, setScope] = useState<KnowledgeScope>("personal");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const { data: documents = [], isLoading } = useKnowledgeDocuments(scope);
  const uploadDoc = useUploadKnowledgeDocument();
  const removeDoc = useRemoveKnowledgeDocument();

  const [showImport, setShowImport] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState<KnowledgeDocument | null>(null);

  // Global "test retrieval" — grep across all visible ready docs (as the agent sees).
  const [query, setQuery] = useState("");
  const debounced = useDebouncedValue(query, 250);
  const searching = debounced.trim().length > 0;
  const { data: search, isFetching } = useKnowledgeSearch(debounced);

  const groups = useMemo<HitGroup[]>(() => {
    if (!search) return [];
    const byDoc = new Map<string, HitGroup>();
    for (const hit of search.hits) {
      const g = byDoc.get(hit.documentId) ?? { document: hit.document, documentId: hit.documentId, hits: [] };
      g.hits.push(hit);
      byDoc.set(hit.documentId, g);
    }
    return [...byDoc.values()];
  }, [search]);

  const counts = useMemo(() => statusCounts(documents), [documents]);
  const shown = statusFilter === "all" ? documents : documents.filter((d) => d.status === statusFilter);

  return (
    <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
      <NavPanelHeader
        left={
          <div className="flex items-baseline gap-2.5">
            <h1 className="text-sm font-semibold">{t("page.title")}</h1>
            {documents.length > 0 && (
              <span className="text-muted-foreground text-xs tabular-nums">
                {t("page.count", { count: documents.length })}
              </span>
            )}
          </div>
        }
        right={
          <Button size="sm" onClick={() => setShowImport(true)}>
            <Plus className="size-4" />
            {t("page.import")}
          </Button>
        }
      />

      <div className="min-h-0 flex-1 px-5 pb-4">
        <div className="bg-card flex h-full overflow-hidden rounded-xl border shadow-sm">
          {/* left quick-nav rail — scope + status filters */}
          <aside className="border-border/70 w-52 shrink-0 overflow-y-auto border-r px-3 py-6">
            <div className="flex flex-col gap-7">
              <RailGroup label={t("table.scope")}>
                {(["personal", "system"] as const).map((s) => (
                  <RailItem key={s} active={scope === s} onClick={() => setScope(s)}>
                    {t(`scope.${s}`)}
                  </RailItem>
                ))}
              </RailGroup>
              <RailGroup label={t("table.status")}>
                {STATUS_FILTERS.map((s) => (
                  <RailItem key={s} active={statusFilter === s} count={counts[s]} onClick={() => setStatusFilter(s)}>
                    {s === "all" ? t("admin.all") : t(`status.${s}`)}
                  </RailItem>
                ))}
              </RailGroup>
            </div>
          </aside>

          {/* [&…>div]:!block — Radix wraps the viewport content in a `display:table` box that
              sizes to content, so a nowrap child (the meta row / a long summary token) expands the
              whole list past the viewport and defeats the rows' `truncate` (overflow is then clipped
              by the card, with no ellipsis). Forcing that box to `block` binds the list to the
              viewport width so `truncate` produces "…". Vertical-only list — no horizontal scroll lost. */}
          <ScrollArea className="min-w-0 flex-1 [&>[data-slot=scroll-area-viewport]>div]:!block">
            <div className="space-y-6 p-6">
              <section className="space-y-3">
                <p className="text-muted-foreground text-sm leading-relaxed text-pretty">{t("page.mapNote")}</p>
                <div className="relative flex items-center">
                  <Search className="text-muted-foreground/70 pointer-events-none absolute left-3 size-4" />
                  <Input
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder={t("page.searchPlaceholder")}
                    className="h-10 pl-9"
                  />
                </div>
              </section>

              {searching ? (
                <SearchResults groups={groups} loading={isFetching && !search} query={debounced} navigate={navigate} />
              ) : isLoading ? (
                <div className="flex h-40 items-center justify-center">
                  <Loader2 className="text-muted-foreground size-6 animate-spin" />
                </div>
              ) : shown.length === 0 ? (
                <Empty className="py-16">
                  <EmptyHeader>
                    <EmptyMedia variant="icon">
                      <FileText className="size-6" />
                    </EmptyMedia>
                    <EmptyTitle>{t("page.empty")}</EmptyTitle>
                    <EmptyDescription>{t("page.emptyHint")}</EmptyDescription>
                  </EmptyHeader>
                  <EmptyContent>
                    <Button size="sm" onClick={() => setShowImport(true)}>
                      <Plus className="size-4" />
                      {t("page.import")}
                    </Button>
                  </EmptyContent>
                </Empty>
              ) : (
                <ul className="-mx-3">
                  {shown.map((doc) => (
                    <li
                      key={doc.id}
                      onClick={() => navigate(`/settings/knowledge/${doc.id}`)}
                      className="group border-border/60 hover:bg-muted/40 flex cursor-pointer items-center gap-3.5 border-b px-3 py-3 transition-colors last:border-b-0"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-sm font-semibold tracking-tight">{doc.title}</div>
                        <div className="text-muted-foreground mt-0.5 truncate text-xs">
                          {doc.summary || doc.source || t("table.noSummary")}
                        </div>
                        <div className="text-muted-foreground/70 mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
                          <StatusBadge status={doc.status} processing={isProcessing(doc)} />
                          <span className="text-border">·</span>
                          <span>{t(`scope.${doc.scope}`)}</span>
                          <span className="text-border">·</span>
                          <span>
                            {t("detail.meta.sections")} {doc.outline.length}
                          </span>
                          <span className="text-border">·</span>
                          <span className="font-mono tabular-nums">{formatTokens(doc.outline)}</span>
                          <span className="text-border">·</span>
                          <span>{formatWhen(doc.updatedAt)}</span>
                        </div>
                      </div>
                      <Button
                        variant="ghost"
                        size="icon"
                        className="text-muted-foreground/60 hover:text-destructive size-7 shrink-0 opacity-0 transition group-hover:opacity-100"
                        aria-label={t("actions.delete")}
                        title={t("actions.delete")}
                        onClick={(e) => {
                          e.stopPropagation();
                          setConfirmDelete(doc);
                        }}
                      >
                        <Trash2 className="size-4" />
                      </Button>
                      <ChevronRight className="text-muted-foreground/40 group-hover:text-muted-foreground size-4 shrink-0" />
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </ScrollArea>
        </div>
      </div>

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

      <Dialog open={Boolean(confirmDelete)} onOpenChange={() => setConfirmDelete(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("detail.deleteTitle")}</DialogTitle>
            <DialogDescription>{t("detail.deleteDescription")}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirmDelete(null)}>
              {t("actions.cancel")}
            </Button>
            <Button
              variant="destructive"
              disabled={removeDoc.isPending}
              onClick={async () => {
                if (confirmDelete) {
                  await removeDoc.mutateAsync(confirmDelete.id);
                  setConfirmDelete(null);
                }
              }}
            >
              {removeDoc.isPending ? <Loader2 className="size-4 animate-spin" /> : t("actions.delete")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

// ---------------------------------------------------------------------------

export function RailGroup({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-0.5">
      <div className="text-muted-foreground/60 mb-1.5 px-2.5 text-xs font-semibold tracking-wider uppercase">
        {label}
      </div>
      {children}
    </div>
  );
}

export function RailItem({
  active,
  count,
  onClick,
  children,
}: {
  active: boolean;
  count?: number;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      onClick={onClick}
      className={cn(
        "flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-sm transition-colors",
        active
          ? "bg-accent text-accent-foreground font-medium"
          : "text-muted-foreground hover:bg-accent/50 hover:text-foreground",
      )}
    >
      <span className="min-w-0 flex-1 truncate">{children}</span>
      {count != null && <span className="text-muted-foreground/50 text-xs tabular-nums">{count}</span>}
    </button>
  );
}

function SearchResults({
  groups,
  loading,
  query,
  navigate,
}: {
  groups: HitGroup[];
  loading: boolean;
  query: string;
  navigate: (to: string) => void;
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
              onClick={() => navigate(`/settings/knowledge/${hit.documentId}`)}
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

  useEffect(() => {
    if (open) setDocScope(defaultScope);
  }, [open, defaultScope]);

  const acceptFile = (picked: File | undefined) => {
    if (!picked) return;
    setFile(picked);
    setTitle((current) => current || picked.name);
  };

  const reset = () => {
    setDocScope(defaultScope);
    setTitle("");
    setFile(null);
    setDragOver(false);
  };

  const submit = () => {
    if (file) void onSubmit(file, title.trim() || undefined, docScope);
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        onOpenChange(next);
        if (!next) reset();
      }}
    >
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{t("import.title")}</DialogTitle>
          <DialogDescription>{t("import.description")}</DialogDescription>
        </DialogHeader>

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
              "bg-background flex size-9 items-center justify-center rounded-lg border transition-colors",
              file ? "border-primary/30 text-foreground/70" : "border-border text-muted-foreground",
            )}
          >
            {file ? <FileText className="size-5" /> : <Upload className="size-5" />}
          </span>
          <span className={cn("font-medium", file ? "font-mono text-xs break-all" : "text-sm")}>
            {file ? file.name : t("import.filePick")}
          </span>
          <span className="text-muted-foreground text-xs">{file ? t("import.fileChosen") : t("import.fileHint")}</span>
          <input
            type="file"
            accept=".md,.markdown,.txt"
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

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            {t("actions.cancel")}
          </Button>
          <Button disabled={!file || isSubmitting} onClick={submit}>
            {isSubmitting ? <Loader2 className="size-4 animate-spin" /> : t("import.submit")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// Dot-chip status — quiet semantic color, matches the retrieval-view design.
export function StatusBadge({ status, processing = false }: { status: KnowledgeDocumentStatus; processing?: boolean }) {
  const { t } = useTranslation("knowledge");
  const base = "inline-flex items-center gap-1.5 text-xs font-medium";

  if (processing) {
    return (
      <span className={cn(base, "text-amber-600 dark:text-amber-400")}>
        <Loader2 className="size-2.5 animate-spin" />
        {t("status.processing")}
      </span>
    );
  }

  const styles: Record<KnowledgeDocumentStatus, { text: string; dot: string }> = {
    ready: { text: "text-green-600 dark:text-green-400", dot: "bg-green-500" },
    pending: { text: "text-amber-600 dark:text-amber-400", dot: "bg-amber-500" },
    rejected: { text: "text-destructive", dot: "bg-destructive" },
  };
  const s = styles[status];
  return (
    <span className={cn(base, s.text)}>
      <span className={cn("size-1.5 rounded-full", s.dot)} />
      {t(`status.${status}`)}
    </span>
  );
}

/** Compact relative-ish timestamp. Falls back to a locale date for older items. */
function formatWhen(ms: number): string {
  const diff = Date.now() - ms;
  const min = Math.floor(diff / 60_000);
  if (min < 1) return "just now";
  if (min < 60) return `${min}m ago`;
  const hours = Math.floor(min / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days}d ago`;
  return new Date(ms).toLocaleDateString();
}
