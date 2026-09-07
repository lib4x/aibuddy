import { useEffect, useMemo, useState } from "react";
import { Brain, ChevronDown, Copy, FileText, Search, Trash2 } from "lucide-react";
import { useTranslation } from "react-i18next";

import type { MemoryHeader, MemoryType } from "@aibuddy/common";

import { formatRelativeTime } from "@/lib/relative-time";
import { cn, formatBytes } from "@/lib/utils";
import { NavPanelHeader } from "@/components/layout/nav-panel-header";
import { RailGroup, RailItem } from "@/components/layout/nav-rail";
import { PageBreadcrumb } from "@/components/layout/page-breadcrumb";
import { PanelCard } from "@/components/layout/panel-card";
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
import { Input } from "@/components/ui/input";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Skeleton } from "@/components/ui/skeleton";
import {
  useClearMemories,
  useDeleteMemory,
  useMemoryDetail,
  useMemoryList,
  usePrefetchMemoryDetail,
} from "@/hooks/queries/use-memory";

/** Backend scan cap (memory-service MAX_FILES). Surfaced so the user sees headroom. */
const MEMORY_CAP = 200;

/**
 * Per-type color — used ONLY as small accents (the type label's dot + word, the memory-mix
 * bar). Never as a big fill, so the surface stays calm and a category still reads at a glance.
 */
const TYPE_META: Record<MemoryType, { text: string; bar: string }> = {
  user: { text: "text-blue-600 dark:text-blue-400", bar: "bg-blue-500" },
  feedback: { text: "text-amber-600 dark:text-amber-400", bar: "bg-amber-500" },
  project: { text: "text-emerald-600 dark:text-emerald-400", bar: "bg-emerald-500" },
  reference: { text: "text-violet-600 dark:text-violet-400", bar: "bg-violet-500" },
};

const TYPE_ORDER: readonly MemoryType[] = ["user", "feedback", "project", "reference"];

type TypeFilter = MemoryType | "all";

/**
 * Memory management — "what your AI remembers about you". Opens with a profile summary (a
 * headline + a memory-mix bar showing the shape of what's stored by type), then a searchable,
 * paginated list of soft cards. Each memory is source-labeled and usage-counted; the user reads
 * the full body and deletes anything they don't want kept. Creation/revision stays with the
 * agent (memory_save / memory_update). The left rail filters by type.
 */
export function MemoryPage() {
  const { t, i18n } = useTranslation("memory");
  const { t: ts } = useTranslation("settings");

  const { data: memories = [], isLoading } = useMemoryList();
  const prefetchDetail = usePrefetchMemoryDetail();
  const deleteMemory = useDeleteMemory();
  const clearMemories = useClearMemories();

  const [query, setQuery] = useState("");
  const [typeFilter, setTypeFilter] = useState<TypeFilter>("all");
  const [expanded, setExpanded] = useState<string | null>(null);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState<number>(DEFAULT_PAGE_SIZE);
  const [pendingDelete, setPendingDelete] = useState<MemoryHeader | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);

  const counts = useMemo(() => {
    const map = new Map<MemoryType, number>();
    for (const m of memories) map.set(m.type, (map.get(m.type) ?? 0) + 1);
    return map;
  }, [memories]);

  const totalBytes = useMemo(() => memories.reduce((sum, m) => sum + m.size, 0), [memories]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return memories.filter((m) => {
      if (typeFilter !== "all" && m.type !== typeFilter) return false;
      if (!q) return true;
      return m.name.toLowerCase().includes(q) || m.description.toLowerCase().includes(q);
    });
  }, [memories, query, typeFilter]);

  // Reset to the first page whenever the result set changes shape.
  useEffect(() => setPage(1), [typeFilter, query]);

  const pageCount = Math.max(1, Math.ceil(filtered.length / pageSize));
  const current = Math.min(page, pageCount);
  const pageItems = filtered.slice((current - 1) * pageSize, current * pageSize);

  async function handleDelete() {
    if (!pendingDelete) return;
    await deleteMemory.mutateAsync(pendingDelete.filename);
    setPendingDelete(null);
  }

  return (
    <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
      <NavPanelHeader
        left={
          <div className="flex items-baseline gap-2.5">
            <PageBreadcrumb
              items={[{ label: ts("sidebar.title", "Settings"), href: "/settings" }, { label: t("title") }]}
            />
          </div>
        }
        right={
          memories.length > 0 ? (
            <Button
              variant="ghost"
              size="sm"
              className="text-muted-foreground hover:text-destructive"
              onClick={() => setConfirmClear(true)}
            >
              <Trash2 className="size-4" />
              {t("actions.clearAll")}
            </Button>
          ) : undefined
        }
      />

      <PanelCard>
        {/* Type filter rail */}
        <aside className="border-border/70 flex w-56 shrink-0 flex-col border-r px-3 py-6">
          <RailGroup label={t("filter.heading")}>
            <RailItem
              active={typeFilter === "all"}
              onClick={() => setTypeFilter("all")}
              trailing={<Count n={memories.length} active={typeFilter === "all"} />}
            >
              {t("filter.all")}
            </RailItem>
            {TYPE_ORDER.map((type) => (
              <RailItem
                key={type}
                active={typeFilter === type}
                onClick={() => setTypeFilter(type)}
                leading={<span className={cn("size-2 shrink-0 rounded-sm", TYPE_META[type].bar)} />}
                trailing={<Count n={counts.get(type) ?? 0} active={typeFilter === type} />}
              >
                {t(`filter.${type}`)}
              </RailItem>
            ))}
          </RailGroup>
        </aside>

        {/* Pane */}
        <ScrollArea className="min-w-0 flex-1">
          <div className="w-full px-9 py-8">
            {isLoading ? (
              <ListSkeleton />
            ) : memories.length === 0 ? (
              <EmptyState title={t("empty.title")} body={t("empty.body")} />
            ) : (
              <>
                {/* Profile hero — the shape of what's remembered */}
                <header className="mb-7">
                  <h1 className="text-xl font-semibold tracking-tight text-balance">
                    {t("hero.title", { count: memories.length })}
                  </h1>
                  <p className="text-muted-foreground mt-2 text-sm">
                    {t("hero.sub", {
                      areas: counts.size,
                      size: formatBytes(totalBytes),
                      remaining: Math.max(0, MEMORY_CAP - memories.length),
                    })}
                  </p>
                  <div className="mt-4">
                    {/* One continuous proportion bar — segments butt together, only the outer
                        corners round (GitHub-language-bar style); gaps + per-segment rounding read
                        as choppy fragments. */}
                    <div className="bg-muted flex h-1.5 overflow-hidden rounded-full">
                      {TYPE_ORDER.filter((ty) => (counts.get(ty) ?? 0) > 0).map((ty) => (
                        <span key={ty} className={TYPE_META[ty].bar} style={{ flexGrow: counts.get(ty) }} />
                      ))}
                    </div>
                    <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1.5">
                      {TYPE_ORDER.map((ty) => (
                        <span key={ty} className="text-muted-foreground inline-flex items-center gap-1.5 text-xs">
                          <span className={cn("size-1.5 rounded-full", TYPE_META[ty].bar)} />
                          {t(`filter.${ty}`)}
                          <span className="text-foreground font-semibold tabular-nums">{counts.get(ty) ?? 0}</span>
                        </span>
                      ))}
                    </div>
                  </div>
                </header>

                {/* Search */}
                <div className="relative mb-5 flex items-center">
                  <Search className="text-muted-foreground/70 pointer-events-none absolute left-3 size-4" />
                  <Input
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder={t("search")}
                    className="h-10 pl-9"
                  />
                </div>

                {/* Card list */}
                {filtered.length === 0 ? (
                  <p className="text-muted-foreground py-10 text-center text-sm">{t("noMatch")}</p>
                ) : (
                  <>
                    <div className="flex flex-col gap-2">
                      {pageItems.map((m) => (
                        <MemoryCard
                          key={m.filename}
                          header={m}
                          lang={i18n.language}
                          expanded={expanded === m.filename}
                          onToggle={() => setExpanded((cur) => (cur === m.filename ? null : m.filename))}
                          onPrefetch={() => prefetchDetail(m.filename)}
                          onDelete={() => setPendingDelete(m)}
                        />
                      ))}
                    </div>

                    <div className="mt-6">
                      <Pagination
                        simple
                        page={current}
                        pageSize={pageSize}
                        total={filtered.length}
                        onPageChange={setPage}
                        onPageSizeChange={(s) => {
                          setPageSize(s);
                          setPage(1);
                        }}
                      />
                    </div>
                  </>
                )}
              </>
            )}
          </div>
        </ScrollArea>
      </PanelCard>

      {/* Delete one */}
      <Dialog open={Boolean(pendingDelete)} onOpenChange={(open) => !open && setPendingDelete(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("deleteDialog.title")}</DialogTitle>
            <DialogDescription>{t("deleteDialog.body", { name: pendingDelete?.name ?? "" })}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setPendingDelete(null)}>
              {t("deleteDialog.cancel")}
            </Button>
            <Button variant="destructive" disabled={deleteMemory.isPending} onClick={handleDelete}>
              {t("deleteDialog.confirm")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Clear all */}
      <Dialog open={confirmClear} onOpenChange={setConfirmClear}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("clearDialog.title")}</DialogTitle>
            <DialogDescription>{t("clearDialog.body", { count: memories.length })}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirmClear(false)}>
              {t("clearDialog.cancel")}
            </Button>
            <Button
              variant="destructive"
              disabled={clearMemories.isPending}
              onClick={async () => {
                await clearMemories.mutateAsync();
                setConfirmClear(false);
              }}
            >
              {t("clearDialog.confirm")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

// ---------------------------------------------------------------------------

function Count({ n, active }: { n: number; active: boolean }) {
  return (
    <span className={cn("text-xs tabular-nums", active ? "text-accent-foreground/60" : "text-muted-foreground/50")}>
      {n}
    </span>
  );
}

function TypeLabel({ type }: { type: MemoryType }) {
  const { t } = useTranslation("memory");
  const meta = TYPE_META[type];
  return (
    <span
      className={cn("inline-flex shrink-0 items-center gap-1.5 text-xs font-semibold whitespace-nowrap", meta.text)}
    >
      <span className={cn("size-1.5 rounded-sm", meta.bar)} />
      {t(`type.${type}`)}
    </span>
  );
}

function MemoryCard({
  header,
  lang,
  expanded,
  onToggle,
  onPrefetch,
  onDelete,
}: {
  header: MemoryHeader;
  lang: string;
  expanded: boolean;
  onToggle: () => void;
  onPrefetch: () => void;
  onDelete: () => void;
}) {
  const { t } = useTranslation("memory");
  const detail = useMemoryDetail(expanded ? header.filename : undefined);
  const neverUsed = header.recallCount === 0;

  // Soft card — no hard border (avoids "card-in-card" inside the PanelCard frame); a filled
  // tint that lifts on hover. The whole card is the toggle; hover warms the body into cache.
  return (
    <div
      className={cn(
        "group/entry bg-muted/40 hover:bg-muted/60 rounded-xl transition-colors",
        expanded && "bg-muted/60",
      )}
    >
      <button
        type="button"
        onClick={onToggle}
        onMouseEnter={onPrefetch}
        className="w-full p-4 text-left focus-visible:outline-none"
      >
        <div className="flex items-start justify-between gap-4">
          {/* TITLE — the hero, its own line. Filename is not here; it lives in the expanded footer. */}
          <h3 className="group-hover/entry:text-primary min-w-0 flex-1 truncate text-sm font-semibold tracking-tight transition-colors">
            {header.name}
          </h3>
          <TypeLabel type={header.type} />
        </div>

        <p className="text-muted-foreground mt-1.5 line-clamp-2 text-sm leading-relaxed">{header.description}</p>

        <div className="mt-3 flex items-center justify-between gap-4">
          <div className="text-muted-foreground flex items-center gap-2 text-xs">
            <span>{t(`source.${header.source}`)}</span>
            <span className="text-border">·</span>
            <span className={cn("tabular-nums", neverUsed && "text-amber-600/80 dark:text-amber-500/70")}>
              {neverUsed ? t("neverUsed") : t("usedCount", { count: header.recallCount })}
            </span>
            <span className="text-border">·</span>
            <span>{formatRelativeTime(header.mtimeMs, lang)}</span>
          </div>
          <ChevronDown
            className={cn("text-muted-foreground/50 size-4 shrink-0 transition-transform", expanded && "rotate-180")}
          />
        </div>
      </button>

      {/* Body — same surface. Prose in a comfortable measure, then a hairline + a small
          technical footer (filename in plain sans, never mono) and the actions. */}
      {expanded && (
        <div className="px-4 pb-4">
          {detail.data ? (
            <>
              <p className="text-muted-foreground text-sm leading-relaxed whitespace-pre-wrap">{detail.data.content}</p>
              <div className="border-border/60 mt-4 flex items-center gap-3.5 border-t pt-3.5">
                <span className="text-muted-foreground/70 inline-flex items-center gap-1.5 text-xs">
                  <FileText className="size-3.5" />
                  {header.filename}
                </span>
                <span className="text-muted-foreground/70 text-xs tabular-nums">{formatBytes(header.size)}</span>
                <div className="ml-auto flex items-center gap-1.5">
                  <Button
                    variant="outline"
                    size="sm"
                    className="h-7 px-2.5 text-xs"
                    onClick={() => void navigator.clipboard.writeText(detail.data?.content ?? "")}
                  >
                    <Copy className="size-3.5" />
                    {t("actions.copy")}
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    className="text-muted-foreground hover:text-destructive h-7 px-2.5 text-xs"
                    onClick={onDelete}
                  >
                    <Trash2 className="size-3.5" />
                    {t("actions.delete")}
                  </Button>
                </div>
              </div>
            </>
          ) : detail.isLoading ? (
            <div className="space-y-2">
              <Skeleton className="h-3 w-full" />
              <Skeleton className="h-3 w-11/12" />
              <Skeleton className="h-3 w-2/3" />
            </div>
          ) : null}
        </div>
      )}
    </div>
  );
}

function ListSkeleton() {
  return (
    <>
      <div className="mb-7 space-y-3">
        <Skeleton className="h-6 w-2/3" />
        <Skeleton className="h-3 w-1/3" />
        <Skeleton className="h-2 w-full rounded-full" />
      </div>
      <div className="flex flex-col gap-2">
        {Array.from({ length: 5 }).map((_, i) => (
          <div key={i} className="bg-muted/40 space-y-2.5 rounded-xl p-4">
            <Skeleton className="h-4 w-2/5" />
            <Skeleton className="h-3 w-4/5" />
            <Skeleton className="h-3 w-1/4" />
          </div>
        ))}
      </div>
    </>
  );
}

function EmptyState({ title, body }: { title: string; body: string }) {
  return (
    <div className="flex flex-col items-center justify-center gap-2 py-20 text-center">
      <Brain className="text-muted-foreground/40 size-8" />
      <p className="text-sm font-medium">{title}</p>
      <p className="text-muted-foreground max-w-sm text-sm">{body}</p>
    </div>
  );
}
