import { useEffect, useMemo, useRef, useState } from "react";
import {
  BookOpen,
  Brain,
  BriefcaseBusiness,
  Copy,
  EllipsisVertical,
  MessageSquare,
  Search,
  Trash2,
  UserRound,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";

import type { MemoryHeader, MemoryType } from "@aibuddy/common";

import { formatRelativeTime } from "@/lib/relative-time";
import { cn, formatBytes } from "@/lib/utils";
import { CapabilityIcon } from "@/components/capability-icon";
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
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { SaveButton } from "@/components/ui/save-button";
import { Skeleton } from "@/components/ui/skeleton";
import {
  useClearMemories,
  useDeleteMemory,
  useMemoryDetail,
  useMemoryList,
  usePrefetchMemoryDetail,
} from "@/hooks/queries/use-memory";

const TYPE_ORDER: readonly MemoryType[] = ["user", "feedback", "project", "reference"];
const TYPE_ICONS = { user: UserRound, feedback: MessageSquare, project: BriefcaseBusiness, reference: BookOpen };
const TYPE_META: Record<MemoryType, { text: string; bar: string }> = {
  user: { text: "text-blue-600 dark:text-blue-400", bar: "bg-blue-500" },
  feedback: { text: "text-amber-600 dark:text-amber-400", bar: "bg-amber-500" },
  project: { text: "text-emerald-600 dark:text-emerald-400", bar: "bg-emerald-500" },
  reference: { text: "text-violet-600 dark:text-violet-400", bar: "bg-violet-500" },
};
type TypeFilter = MemoryType | "all";

export function MemoryPage() {
  const { t, i18n } = useTranslation("memory");
  const { t: ts } = useTranslation("settings");
  const { data: memories = [], isLoading, error, refetch } = useMemoryList();
  const prefetch = usePrefetchMemoryDetail();
  const remove = useDeleteMemory();
  const clear = useClearMemories();
  const [query, setQuery] = useState("");
  const [typeFilter, setTypeFilter] = useState<TypeFilter>("all");
  const [active, setActive] = useState<MemoryHeader | null>(null);
  const [pendingDelete, setPendingDelete] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState<number>(DEFAULT_PAGE_SIZE);
  const detail = useMemoryDetail(active?.filename);
  const listRef = useRef<HTMLDivElement>(null);
  const counts = useMemo(() => {
    const map = new Map<MemoryType, number>();
    for (const m of memories) map.set(m.type, (map.get(m.type) ?? 0) + 1);
    return map;
  }, [memories]);
  const filtered: MemoryHeader[] = memories.filter(
    (m: MemoryHeader) =>
      (typeFilter === "all" || m.type === typeFilter) &&
      (m.name + " " + m.description).toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()),
  );
  useEffect(() => {
    setPage(1);
    listRef.current?.scrollTo({ top: 0 });
  }, [query, typeFilter]);
  const current = Math.min(page, Math.max(1, Math.ceil(filtered.length / pageSize)));
  useEffect(() => {
    if (page !== current) setPage(current);
  }, [page, current]);
  const changePage = (next: number) => {
    setPage(next);
    listRef.current?.scrollTo({ top: 0 });
  };

  const notifyError = (error: Error) => toast.error(error.message);
  const ActiveIcon = active ? TYPE_ICONS[active.type] : Brain;

  return (
    <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
      <NavPanelHeader
        left={
          <div className="flex items-baseline gap-2.5">
            <PageBreadcrumb items={[{ label: ts("sidebar.title"), href: "/settings" }, { label: t("title") }]} />
            {!isLoading && !error && (
              <span className="text-muted-foreground text-xs tabular-nums">
                {t("summaryCount", { count: memories.length })}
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
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={t("search")}
                aria-label={t("search")}
              />
            </div>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="outline" size="icon" aria-label={t("more")} disabled={!memories.length}>
                  <EllipsisVertical className="size-4" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem className="text-destructive" onSelect={() => setConfirmClear(true)}>
                  <Trash2 className="size-4" />
                  {t("actions.clearAll")}
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
          <div className="flex gap-1 overflow-x-auto" aria-label={t("filter.heading")}>
            {(["all", ...TYPE_ORDER] as const).map((type) => (
              <Button
                key={type}
                variant={typeFilter === type ? "secondary" : "ghost"}
                size="sm"
                aria-pressed={typeFilter === type}
                onClick={() => setTypeFilter(type)}
              >
                {t(`filter.${type}`)}
                <span className="text-muted-foreground text-xs tabular-nums">
                  {type === "all" ? memories.length : (counts.get(type) ?? 0)}
                </span>
              </Button>
            ))}
          </div>
          <p className="text-muted-foreground text-sm">{t("overviewHint")}</p>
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
                {t("retry")}
              </Button>
            </div>
          ) : !memories.length ? (
            <div className="flex flex-col items-center gap-3 py-20 text-center">
              <Brain className="text-muted-foreground size-9" />
              <p className="font-medium">{t("empty.title")}</p>
              <p className="text-muted-foreground max-w-md text-sm">{t("empty.body")}</p>
            </div>
          ) : !filtered.length ? (
            <div className="flex flex-col items-center gap-3 py-20 text-center">
              <p className="text-muted-foreground text-sm">{t("noMatch")}</p>
              <Button
                variant="outline"
                onClick={() => {
                  setQuery("");
                  setTypeFilter("all");
                }}
              >
                {t("listResetFilters")}
              </Button>
            </div>
          ) : (
            <div className="grid gap-3 md:grid-cols-2">
              {filtered.slice((current - 1) * pageSize, current * pageSize).map((m) => {
                const Icon = TYPE_ICONS[m.type];
                return (
                  <button
                    key={m.filename}
                    type="button"
                    onClick={() => setActive(m)}
                    onMouseEnter={() => prefetch(m.filename)}
                    onFocus={() => prefetch(m.filename)}
                    className="card hover:bg-muted/50 focus-visible:ring-ring flex h-full items-start gap-3 rounded-xl p-4 text-left transition-colors focus-visible:ring-2 focus-visible:outline-none"
                  >
                    <CapabilityIcon>
                      <Icon className="size-5" />
                    </CapabilityIcon>
                    <span className="flex min-w-0 flex-1 flex-col self-stretch">
                      <span className="flex items-start justify-between gap-3">
                        <span className="line-clamp-2 min-h-10 min-w-0 flex-1 text-sm leading-5 font-medium break-words">
                          {m.name}
                        </span>
                        <span className="shrink-0">
                          <TypeLabel type={m.type} />
                        </span>
                      </span>
                      <span className="text-muted-foreground mt-1 line-clamp-2 min-h-10 text-sm leading-5 break-words">
                        {m.description}
                      </span>
                      <span className="text-muted-foreground border-border/50 mt-3 flex min-h-6 flex-wrap items-center gap-x-3 gap-y-1 border-t pt-2 text-xs">
                        <span>{t(`source.${m.source}`)}</span>
                        <span>{m.recallCount ? t("usedCount", { count: m.recallCount }) : t("neverUsed")}</span>
                        <span
                          className="ml-auto shrink-0 whitespace-nowrap"
                          title={new Date(m.mtimeMs).toLocaleString(i18n.language)}
                        >
                          {formatRelativeTime(m.mtimeMs, i18n.language)}
                        </span>
                      </span>
                    </span>
                  </button>
                );
              })}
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
              total={filtered.length}
              onPageChange={changePage}
              onPageSizeChange={(size) => {
                setPageSize(size);
                changePage(1);
              }}
            />
          </div>
        </footer>
      )}
      <Dialog
        open={Boolean(active) && !pendingDelete}
        onOpenChange={(open) => {
          if (!open) setActive(null);
        }}
      >
        <DialogContent className="flex h-[90dvh] flex-col gap-3 overflow-hidden pb-3 sm:h-[80dvh] sm:max-w-4xl">
          <DialogHeader>
            <DialogTitle>{t("details")}</DialogTitle>
            <DialogDescription>{active?.name}</DialogDescription>
          </DialogHeader>
          {active && (
            <>
              <div className="flex shrink-0 items-center gap-3 border-b pb-4">
                <CapabilityIcon detail>
                  <ActiveIcon className="size-6" />
                </CapabilityIcon>
                <div className="min-w-0">
                  <p className="font-medium break-words">{active.name}</p>
                  <TypeLabel type={active.type} />
                </div>
              </div>
              <div className="min-h-0 flex-1 overflow-y-auto">
                {detail.isLoading ? (
                  <Skeleton className="h-24 w-full" />
                ) : detail.error ? (
                  <div role="alert" className="space-y-3">
                    <p className="text-destructive text-sm">{detail.error.message}</p>
                    <Button variant="outline" onClick={() => void detail.refetch()}>
                      {t("retry")}
                    </Button>
                  </div>
                ) : (
                  <>
                    <p className="text-muted-foreground mb-4 text-xs">
                      {t(`source.${active.source}`)} · {t("usedCount", { count: active.recallCount })} ·{" "}
                      {formatRelativeTime(active.mtimeMs, i18n.language)}
                    </p>
                    <p className="text-sm leading-7 break-words whitespace-pre-wrap">{detail.data?.content}</p>
                    <p className="text-muted-foreground mt-6 border-t pt-3 text-xs break-all">
                      {active.filename} · {formatBytes(active.size)}
                    </p>
                  </>
                )}
              </div>
              <DialogFooter className="shrink-0 border-t pt-3">
                <Button variant="ghost" className="text-destructive" onClick={() => setPendingDelete(true)}>
                  <Trash2 className="size-4" />
                  {t("actions.delete")}
                </Button>
                <Button
                  variant="outline"
                  disabled={!detail.data}
                  onClick={() =>
                    void navigator.clipboard
                      .writeText(detail.data?.content ?? "")
                      .then(() => toast.success(t("copied")))
                      .catch(notifyError)
                  }
                >
                  <Copy className="size-4" />
                  {t("actions.copy")}
                </Button>
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>
      <Dialog
        open={pendingDelete || confirmClear}
        onOpenChange={(open) => {
          if (!open && !remove.isPending && !clear.isPending) {
            setPendingDelete(false);
            setConfirmClear(false);
          }
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t(confirmClear ? "clearDialog.title" : "deleteDialog.title")}</DialogTitle>
            <DialogDescription>
              {confirmClear
                ? t("clearDialog.body", { count: memories.length })
                : t("deleteDialog.body", { name: active?.name ?? "" })}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              variant="outline"
              disabled={remove.isPending || clear.isPending}
              onClick={() => {
                setPendingDelete(false);
                setConfirmClear(false);
              }}
            >
              {t("deleteDialog.cancel")}
            </Button>
            <SaveButton
              variant="destructive"
              className="bg-destructive hover:bg-destructive/90 text-white"
              pending={remove.isPending || clear.isPending}
              label={t(confirmClear ? "clearDialog.confirm" : "deleteDialog.confirm")}
              onClick={() => {
                const onSuccess = () => {
                  setActive(null);
                  setPendingDelete(false);
                  setConfirmClear(false);
                };
                if (confirmClear) clear.mutate(undefined, { onSuccess, onError: notifyError });
                else if (active) remove.mutate(active.filename, { onSuccess, onError: notifyError });
              }}
            />
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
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
