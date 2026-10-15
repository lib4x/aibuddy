import { useCallback, useEffect, useRef, useState } from "react";
import {
  CircleSlash,
  EllipsisVertical,
  Eye,
  FileText,
  ListChecks,
  ListTree,
  Loader2,
  RefreshCw,
  Save,
  Search,
  Send,
  SquarePen,
  Trash2,
  TriangleAlert,
  X,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import { useNavigate, useSearchParams } from "react-router-dom";
import { toast } from "sonner";

import type { KnowledgeSection } from "@aibuddy/common";

import { formatTokens, isProcessing } from "@/lib/knowledge";
import { cn } from "@/lib/utils";
import { MessageResponse } from "@/components/ai-elements/message";
import { CapabilityIcon } from "@/components/capability-icon";
import { RevisionHistory } from "@/components/knowledge/revision-history";
import { StatusBadge } from "@/components/knowledge/status-badge";
import { NavPanelHeader } from "@/components/layout/nav-panel-header";
import { PageBreadcrumb } from "@/components/layout/page-breadcrumb";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { SaveButton } from "@/components/ui/save-button";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import {
  useKnowledgeDocument,
  useKnowledgeSearch,
  useReingestKnowledgeDocument,
  useRemoveKnowledgeDocument,
  useReviewKnowledgeDocument,
} from "@/hooks/queries/use-knowledge";
import { useDebouncedValue } from "@/hooks/use-debounced-value";

export function KnowledgeDetailPage({
  id,
  variant = "settings",
  embedded = false,
  onDeleted,
}: {
  id: string;
  variant?: "settings" | "admin";
  embedded?: boolean;
  onDeleted?: () => void;
}) {
  const { t } = useTranslation("knowledge");
  const { t: ts } = useTranslation("settings");
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const backHref = variant === "admin" ? "/admin/knowledge" : "/settings/knowledge";

  const { data: document, isLoading, error, refetch } = useKnowledgeDocument(id);
  // Review (edit + publish / reject): admins on the admin route; owners of personal
  // docs on the settings route — only they see those docs (the server enforces both).
  const canReview = variant === "admin" || document?.scope === "personal";
  // The review workbench (source ↔ text, supersede confirmation) is an admin page.
  const hasWorkbench = variant === "admin";
  // Revision history applies to controlled (numbered) documents only.
  const [embeddedTab, setEmbeddedTab] = useState("content");
  const tab =
    document?.docNumber && (embedded ? embeddedTab : searchParams.get("tab")) === "versions" ? "versions" : "content";
  const setTab = (next: string) => {
    if (embedded) {
      setEmbeddedTab(next);
      return;
    }
    setSearchParams((p) => {
      if (next === "versions") p.set("tab", "versions");
      else p.delete("tab");
      return p;
    });
  };
  const reviewHref = `/admin/knowledge/${id}/review`;
  // Converting / failed / superseded are system-driven states — no review actions on them.
  const reviewable = document?.status === "pending" || document?.status === "rejected" || document?.status === "ready";
  const reingestDoc = useReingestKnowledgeDocument();
  const removeDoc = useRemoveKnowledgeDocument();
  const reviewDoc = useReviewKnowledgeDocument();

  const [editing, setEditing] = useState(false);
  const [showReingest, setShowReingest] = useState(false);
  const [showDelete, setShowDelete] = useState(false);

  // Editor buffer (admin edit mode), seeded from the document on load / refresh.
  const [markdown, setMarkdown] = useState("");
  const [summary, setSummary] = useState("");
  useEffect(() => {
    if (document) {
      setMarkdown(document.markdown);
      setSummary(document.summary ?? "");
    }
  }, [document]);

  const dirty = Boolean(document) && (markdown !== document?.markdown || summary !== (document?.summary ?? ""));
  const saving = reviewDoc.isPending;
  const save = (status?: "ready" | "rejected") =>
    reviewDoc
      .mutateAsync({ id, input: { markdown, summary: summary.trim() || undefined, status } })
      .then(() => {
        if (embedded) setEditing(false);
      })
      .catch((error: Error) => toast.error(error.message));

  // Rendered-prose headings get index ids so the outline / grep hits can scroll to them.
  const proseRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (editing || !document) return;
    const root = proseRef.current;
    if (!root) return;
    const heads = root.querySelectorAll("h1,h2,h3,h4,h5,h6");
    document.outline.forEach((_, i) => {
      const el = heads[i] as HTMLElement | undefined;
      if (el) el.id = `kb-sec-${i}`;
    });
  }, [document, editing]);

  const jumpTo = useCallback(
    (anchor: string) => {
      if (!document) return;
      const i = document.outline.findIndex((s) => s.anchor === anchor);
      if (i < 0) return;
      proseRef.current?.querySelector(`#kb-sec-${i}`)?.scrollIntoView({ behavior: "smooth", block: "start" });
    },
    [document],
  );

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
      {embedded ? (
        <>
          <div className="flex shrink-0 items-center gap-2 border-b pb-3">
            <div className="flex min-w-0 flex-1 items-center gap-3">
              <span className="hidden sm:block">
                <CapabilityIcon>
                  <FileText className="size-5" />
                </CapabilityIcon>
              </span>
              <DialogTitle className="truncate text-base" title={document?.title}>
                {document?.title || t("layout.details")}
              </DialogTitle>
              <DialogDescription className="sr-only">{t("layout.details")}</DialogDescription>
            </div>
            <div className="flex shrink-0 items-center gap-1 sm:gap-2">
              {canReview &&
                reviewable &&
                (editing ? (
                  <>
                    <Button
                      variant="ghost"
                      size="sm"
                      disabled={saving}
                      onClick={() => {
                        setMarkdown(document?.markdown ?? "");
                        setSummary(document?.summary ?? "");
                        setEditing(false);
                      }}
                    >
                      {t("actions.cancel")}
                    </Button>
                    <SaveButton
                      size="sm"
                      pending={saving}
                      disabled={!dirty}
                      label={t("detail.save")}
                      icon={Save}
                      onClick={() => void save()}
                    />
                  </>
                ) : (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      setTab("content");
                      setEditing(true);
                    }}
                  >
                    <SquarePen className="size-4" />
                    {t("detail.edit")}
                  </Button>
                ))}
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="size-8"
                    disabled={!document || saving}
                    aria-label={t("layout.more")}
                  >
                    <EllipsisVertical className="size-4" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuItem onSelect={() => setShowReingest(true)}>
                    <RefreshCw className="size-4" />
                    {t("detail.reingest")}
                  </DropdownMenuItem>
                  {canReview && reviewable && document?.status !== "ready" && (
                    <DropdownMenuItem onSelect={() => void save("ready")}>
                      <Send className="size-4" />
                      {t("detail.publish")}
                    </DropdownMenuItem>
                  )}
                  {canReview && reviewable && document?.status !== "rejected" && (
                    <DropdownMenuItem onSelect={() => void save("rejected")}>
                      <CircleSlash className="size-4" />
                      {t("detail.reject")}
                    </DropdownMenuItem>
                  )}
                  <DropdownMenuItem className="text-destructive" onSelect={() => setShowDelete(true)}>
                    <Trash2 className="size-4" />
                    {t("detail.delete")}
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
              <DialogClose asChild>
                <Button variant="ghost" size="icon" className="size-8" disabled={saving} aria-label={t("layout.close")}>
                  <X className="size-4" />
                </Button>
              </DialogClose>
            </div>
          </div>
          {document?.docNumber && (
            <Tabs value={tab} onValueChange={setTab} className="shrink-0 pt-3">
              <TabsList>
                <TabsTrigger value="content">{t("versions.content")}</TabsTrigger>
                <TabsTrigger value="versions" disabled={editing}>
                  {t("versions.tab")}
                </TabsTrigger>
              </TabsList>
            </Tabs>
          )}
        </>
      ) : (
        <NavPanelHeader
          left={
            <div className="flex min-w-0 items-center gap-3">
              {!embedded && (
                <PageBreadcrumb
                  items={
                    variant === "admin"
                      ? [{ label: t("admin.title"), href: backHref }, { label: document?.title ?? "…" }]
                      : [
                          { label: ts("sidebar.title", "Settings"), href: "/settings" },
                          { label: t("page.title"), href: backHref },
                          { label: document?.title ?? "…" },
                        ]
                  }
                />
              )}
              {document?.docNumber && (
                <Tabs value={tab} onValueChange={setTab}>
                  <TabsList>
                    <TabsTrigger value="content">{t("versions.content")}</TabsTrigger>
                    <TabsTrigger value="versions">{t("versions.tab")}</TabsTrigger>
                  </TabsList>
                </Tabs>
              )}
            </div>
          }
          right={
            <div className="flex flex-wrap items-center gap-2">
              {canReview && reviewable && (
                <>
                  {hasWorkbench && document?.status !== "ready" && (
                    <Button variant="outline" size="sm" onClick={() => navigate(reviewHref)}>
                      <ListChecks className="size-4" />
                      {t("admin.review")}
                    </Button>
                  )}
                  <Button variant="outline" size="sm" onClick={() => setEditing((v) => !v)}>
                    {editing ? <Eye className="size-4" /> : <SquarePen className="size-4" />}
                    {editing ? t("detail.preview") : t("detail.edit")}
                  </Button>
                  {editing && !embedded && (
                    <Button variant="outline" size="sm" disabled={!dirty || saving} onClick={() => void save()}>
                      {saving ? <Loader2 className="size-4 animate-spin" /> : <Save className="size-4" />}
                      {t("detail.save")}
                    </Button>
                  )}
                  {document?.status !== "ready" && (
                    <Button
                      size="sm"
                      disabled={saving}
                      // A numbered document publishes through the review workbench, where the
                      // supersede of its current revision is confirmed explicitly.
                      onClick={() => (hasWorkbench && document?.docNumber ? navigate(reviewHref) : void save("ready"))}
                    >
                      <Send className="size-4" />
                      {t("detail.publish")}
                    </Button>
                  )}
                  {document?.status !== "rejected" && (
                    <Button
                      variant="ghost"
                      size="sm"
                      className="text-muted-foreground"
                      disabled={saving}
                      onClick={() => void save("rejected")}
                    >
                      <CircleSlash className="size-4" />
                      {t("detail.reject")}
                    </Button>
                  )}
                </>
              )}
              <Button variant="outline" size="sm" onClick={() => setShowReingest(true)}>
                <RefreshCw className="size-4" />
                {t("detail.reingest")}
              </Button>
              <Button
                variant="ghost"
                size="icon"
                className="text-muted-foreground hover:text-destructive size-8"
                aria-label={t("detail.delete")}
                onClick={() => setShowDelete(true)}
              >
                <Trash2 className="size-4" />
              </Button>
            </div>
          }
        />
      )}

      {tab === "versions" && document ? (
        <RevisionHistory document={document} basePath={backHref} compact={embedded} />
      ) : (
        <ScrollArea className="min-h-0 flex-1">
          {error ? (
            <div role="alert" className="space-y-3 p-6">
              <p className="text-destructive text-sm">{error.message}</p>
              <Button variant="outline" onClick={() => void refetch()}>
                {t("layout.retry")}
              </Button>
            </div>
          ) : isLoading || !document ? (
            <div className="flex h-40 items-center justify-center">
              <Loader2 className="text-muted-foreground size-6 animate-spin" />
            </div>
          ) : (
            <div
              className={cn(
                "mx-auto grid max-w-6xl grid-cols-1 gap-8 p-6 md:grid-cols-[minmax(0,1fr)_236px]",
                embedded && "gap-6 px-0 py-4 md:grid-cols-[minmax(0,1fr)_200px]",
              )}
            >
              {embedded && (
                <details className="rounded-md border p-3 md:hidden">
                  <summary className="cursor-pointer text-sm font-medium">{t("layout.chapters")}</summary>
                  <div className="mt-3 max-h-64 overflow-y-auto">
                    <RetrievalPanel documentTitle={document.title} outline={document.outline} onJump={jumpTo} />
                  </div>
                </details>
              )}
              <main className="min-w-0">
                {/* header: meta + title + map entry */}
                <header className="border-border border-b pb-6">
                  <div className="text-muted-foreground/80 flex flex-wrap items-center gap-2 text-xs">
                    <span>{t(`scope.${document.scope}`)}</span>
                    <span className="text-border">·</span>
                    <span>
                      {t("detail.meta.sections")} {document.outline.length}
                    </span>
                    <span className="text-border">·</span>
                    <span className="tabular-nums">{formatTokens(document.outline)}</span>
                    {variant === "admin" && document.ownerId && (
                      <>
                        <span className="text-border">·</span>
                        <span className="font-mono">{document.ownerId.slice(0, 8)}</span>
                      </>
                    )}
                    <span className="text-border">·</span>
                    <span>{new Date(document.updatedAt).toLocaleDateString()}</span>
                    <StatusBadge status={document.status} processing={isProcessing(document)} />
                  </div>
                  {!embedded && (
                    <div className="mt-3 flex items-center gap-3">
                      <CapabilityIcon detail>
                        <FileText className="size-6" />
                      </CapabilityIcon>
                      <h1 className="min-w-0 text-xl font-semibold break-words">{document.title}</h1>
                    </div>
                  )}

                  <div className="bg-muted/50 mt-4 rounded-xl p-4">
                    <div className="text-muted-foreground/70 mb-1.5 flex items-center gap-1.5 text-xs font-semibold tracking-wide uppercase">
                      <Search className="size-3" />
                      {t("detail.mapEntry")}
                    </div>
                    {editing ? (
                      <Input
                        value={summary}
                        onChange={(e) => setSummary(e.target.value)}
                        placeholder={t("detail.summaryPlaceholder")}
                      />
                    ) : (
                      <p className="text-foreground/85 text-sm leading-relaxed">
                        {document.summary || (
                          <span className="text-muted-foreground italic">{t("table.noSummary")}</span>
                        )}
                      </p>
                    )}
                  </div>
                </header>

                {/* Advisory quality gate: no Markdown headings → empty outline → the
                  agent can't navigate by section. Never blocks; prompts a fix. */}
                {document.markdown && document.outline.length === 0 && (
                  <div className="mt-4 flex items-start gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-700 dark:text-amber-400">
                    <TriangleAlert className="mt-0.5 size-4 shrink-0" />
                    <span>{t("detail.noHeadingsWarning")}</span>
                  </div>
                )}

                {/* body: rendered prose (read) or raw editor (admin edit) */}
                {editing ? (
                  <div className="mt-6 space-y-1.5">
                    <Label htmlFor="kb-markdown">{t("detail.markdownLabel")}</Label>
                    <Textarea
                      id="kb-markdown"
                      value={markdown}
                      onChange={(e) => setMarkdown(e.target.value)}
                      placeholder={t("detail.markdownPlaceholder")}
                      className="min-h-[60vh] font-mono text-xs leading-relaxed"
                    />
                    <p className="text-muted-foreground text-xs">{t("detail.markdownHint")}</p>
                  </div>
                ) : (
                  <div
                    ref={proseRef}
                    // No own max-w: the reading measure is single-sourced by the outer `max-w-6xl`
                    // grid minus the fixed 236px panel, so the prose column lands at ~836px (~52 CJK
                    // chars/line). Because the panel is fixed-width, capping the container IS capping
                    // the line length — the only cap that matters for this reading view; a second cap
                    // here was near-dead (only bit in a ~720–767px sliver, left-aligning the prose).
                    className="font-prose mt-7 text-base leading-8 [&_h1]:scroll-mt-24 [&_h2]:scroll-mt-24 [&_h3]:scroll-mt-24 [&_h4]:scroll-mt-24"
                  >
                    <MessageResponse>{document.markdown}</MessageResponse>
                  </div>
                )}
              </main>

              <div className={embedded ? "hidden md:block" : undefined}>
                <RetrievalPanel documentTitle={document.title} outline={document.outline} onJump={jumpTo} />
              </div>
            </div>
          )}
        </ScrollArea>
      )}

      <ReingestDialog
        open={showReingest}
        onOpenChange={setShowReingest}
        isSubmitting={reingestDoc.isPending}
        onSubmit={async (text) => {
          await reingestDoc.mutateAsync({ id, text });
          setShowReingest(false);
        }}
      />

      <Dialog open={showDelete} onOpenChange={setShowDelete}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("detail.deleteTitle")}</DialogTitle>
            <DialogDescription>{t("detail.deleteDescription")}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setShowDelete(false)}>
              {t("actions.cancel")}
            </Button>
            <Button
              variant="destructive"
              disabled={removeDoc.isPending}
              onClick={async () => {
                try {
                  await removeDoc.mutateAsync(id);
                  setShowDelete(false);
                  if (onDeleted) onDeleted();
                  else navigate(backHref);
                } catch (error) {
                  if (error instanceof Error) toast.error(error.message);
                }
              }}
            >
              {removeDoc.isPending ? <Loader2 className="size-4 animate-spin" /> : t("detail.delete")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Retrieval panel — scoped search_docs ⇄ read_section outline (the agent's view)
// ---------------------------------------------------------------------------

function RetrievalPanel({
  documentTitle,
  outline,
  onJump,
}: {
  documentTitle: string;
  outline: KnowledgeSection[];
  onJump: (anchor: string) => void;
}) {
  const { t } = useTranslation("knowledge");
  const [query, setQuery] = useState("");
  const debounced = useDebouncedValue(query, 250);
  const searching = debounced.trim().length > 0;
  const { data, isFetching } = useKnowledgeSearch(debounced, documentTitle);

  return (
    <aside className="flex flex-col gap-4 self-start md:sticky md:top-4">
      <div className="relative flex items-center">
        <Search className="text-muted-foreground pointer-events-none absolute left-3 size-3.5" />
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={t("detail.searchInDoc")}
          className="border-border bg-card focus-visible:border-foreground h-9 w-full rounded-lg border pr-3 pl-9 text-sm outline-none focus-visible:ring-[3px] focus-visible:ring-black/5"
        />
      </div>

      {searching ? (
        <div>
          <PanelLabel>search_docs · {data ? `${data.hits.length} ${t("detail.hits")}` : "…"}</PanelLabel>
          {isFetching && !data ? (
            <Loader2 className="text-muted-foreground mt-1 size-4 animate-spin" />
          ) : data && data.hits.length > 0 ? (
            <div className="flex flex-col gap-0.5">
              {data.hits.map((hit, i) => (
                <button
                  key={`${hit.sectionAnchor}-${i}`}
                  onClick={() => onJump(hit.sectionAnchor)}
                  className="hover:bg-muted/60 flex flex-col gap-1 rounded-lg px-2.5 py-2 text-left"
                >
                  <span className="text-foreground/85 line-clamp-2 text-xs leading-snug">{hit.text}</span>
                  <span className="flex items-center gap-1.5">
                    <span className="bg-muted text-foreground rounded px-1.5 py-0.5 font-mono text-xs">
                      §{hit.sectionAnchor}
                    </span>
                    <span className="text-muted-foreground truncate text-xs">{hit.sectionTitle}</span>
                  </span>
                </button>
              ))}
            </div>
          ) : (
            <p className="text-muted-foreground px-1 text-xs">{t("detail.noHits")}</p>
          )}
        </div>
      ) : (
        <div>
          <PanelLabel>
            <ListTree className="size-3" />
            {t("detail.structure")}
          </PanelLabel>
          <nav className="flex flex-col">
            {outline.length === 0 ? (
              <p className="text-muted-foreground px-1 text-xs">{t("detail.noHeadings")}</p>
            ) : (
              outline.map((s) => (
                <button
                  key={s.anchor}
                  onClick={() => onJump(s.anchor)}
                  className="text-muted-foreground hover:text-foreground grid grid-cols-[auto_1fr_auto] items-center gap-2 py-1.5 text-left text-xs"
                  style={{ paddingLeft: (s.level - 1) * 12 }}
                >
                  <span className="text-muted-foreground/60 font-mono text-xs">§{s.anchor}</span>
                  <span className="truncate">{s.title}</span>
                  <span className="text-muted-foreground/40 text-xs tabular-nums">{s.tokens}</span>
                </button>
              ))
            )}
          </nav>
        </div>
      )}
    </aside>
  );
}

function PanelLabel({ children }: { children: React.ReactNode }) {
  return (
    <div className="text-muted-foreground/70 mb-2.5 flex items-center gap-1.5 text-xs font-semibold tracking-wide uppercase">
      {children}
    </div>
  );
}

function ReingestDialog({
  open,
  onOpenChange,
  isSubmitting,
  onSubmit,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  isSubmitting: boolean;
  onSubmit: (text: string) => Promise<void>;
}) {
  const { t } = useTranslation("knowledge");
  const [text, setText] = useState("");
  const [submitError, setSubmitError] = useState<string | null>(null);
  useEffect(() => {
    if (open) {
      setText("");
      setSubmitError(null);
    }
  }, [open]);

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (isSubmitting) return;
        onOpenChange(next);
        if (!next) setText("");
      }}
    >
      <DialogContent className="flex h-[90dvh] flex-col gap-3 overflow-hidden pb-3 sm:h-[80dvh] sm:max-w-4xl">
        <DialogHeader>
          <DialogTitle>{t("detail.reingestTitle")}</DialogTitle>
          <DialogDescription>{t("detail.reingestDescription")}</DialogDescription>
        </DialogHeader>
        <Textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder={t("import.textPlaceholder")}
          disabled={isSubmitting}
          aria-label={t("detail.markdownLabel")}
          className="min-h-0 flex-1 resize-none font-mono text-xs"
        />
        {submitError && (
          <p role="alert" className="text-destructive text-sm">
            {submitError}
          </p>
        )}
        <DialogFooter className="shrink-0 border-t pt-3">
          <Button variant="outline" disabled={isSubmitting} onClick={() => onOpenChange(false)}>
            {t("actions.cancel")}
          </Button>
          <SaveButton
            disabled={!text.trim()}
            pending={isSubmitting}
            label={t("detail.reingest")}
            icon={RefreshCw}
            onClick={() => {
              setSubmitError(null);
              void onSubmit(text.trim()).catch((error: unknown) =>
                setSubmitError(error instanceof Error ? error.message : t("layout.failed")),
              );
            }}
          />
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
