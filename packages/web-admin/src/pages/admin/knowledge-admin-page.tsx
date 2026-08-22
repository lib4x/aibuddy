import { useMemo, useState } from "react";
import { CircleSlash, FileText, Library, Loader2, Send } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";

import type { KnowledgeDocumentStatus } from "@aibuddy/common";

import { isProcessing, statusCounts } from "@aibuddy/app/lib/knowledge";
import { cn } from "@aibuddy/app/lib/utils";
import { NavPanelHeader } from "@aibuddy/app/components/layout/nav-panel-header";
import { RailGroup, RailItem } from "@aibuddy/app/components/layout/nav-rail";
import { Button } from "@aibuddy/app/components/ui/button";
import { ScrollArea } from "@aibuddy/app/components/ui/scroll-area";
import { useAllKnowledgeDocuments, useReviewKnowledgeDocument } from "@aibuddy/app/hooks/queries/use-knowledge";

import { StatusBadge } from "@aibuddy/app/pages/knowledge/knowledge-list-page";

type Filter = "all" | KnowledgeDocumentStatus;
const STATUS_FILTERS: Filter[] = ["all", "pending", "ready", "rejected"];

/**
 * Admin review console for the knowledge base — every document across all owners
 * and scopes. Left rail filters by status; each row publishes / rejects inline or
 * opens the detail review editor. Only `ready` documents are visible to the agent.
 */
export function KnowledgeAdminPage() {
  const { t } = useTranslation("knowledge");
  const navigate = useNavigate();
  const { data: documents = [], isLoading } = useAllKnowledgeDocuments();
  const reviewDoc = useReviewKnowledgeDocument();

  const [filter, setFilter] = useState<Filter>("all");
  const [busyId, setBusyId] = useState<string | null>(null);

  const counts = useMemo(() => statusCounts(documents), [documents]);
  const shown = filter === "all" ? documents : documents.filter((d) => d.status === filter);

  const setStatus = async (id: string, status: KnowledgeDocumentStatus) => {
    setBusyId(id);
    try {
      await reviewDoc.mutateAsync({ id, input: { status } });
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
      <NavPanelHeader
        left={
          <div className="flex items-center gap-2.5">
            <Library className="text-muted-foreground size-4" />
            <h1 className="text-sm font-semibold">{t("admin.title")}</h1>
          </div>
        }
      />

      <div className="min-h-0 flex-1 px-4 pt-0 pb-2">
        <div className="bg-card flex h-full overflow-hidden rounded-xl border shadow-sm">
          <aside className="border-border/70 w-60 shrink-0 overflow-y-auto border-r px-3 py-6">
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
          </aside>

          {/* [&…>div]:!block — bind the Radix viewport (a content-sized `display:table` box) to the
              viewport width so rows' `truncate` yields "…" instead of overflowing and being clipped
              by the card. Same fix as the settings list; see comment there. */}
          <ScrollArea className="min-w-0 flex-1 [&>[data-slot=scroll-area-viewport]>div]:!block">
            <div className="p-6">
              <p className="text-muted-foreground mb-5 text-sm">{t("admin.subtitle")}</p>

              {isLoading ? (
                <div className="flex h-40 items-center justify-center">
                  <Loader2 className="text-muted-foreground size-6 animate-spin" />
                </div>
              ) : shown.length === 0 ? (
                <div className="border-border/60 text-muted-foreground flex flex-col items-center gap-2 rounded-xl border border-dashed py-16 text-sm">
                  <FileText className="size-6 opacity-60" />
                  {filter === "all" ? t("admin.empty") : t("admin.emptyFiltered")}
                </div>
              ) : (
                <ul className="-mx-3">
                  {shown.map((doc) => {
                    const busy = busyId === doc.id;
                    const processing = isProcessing(doc);
                    return (
                      <li
                        key={doc.id}
                        onClick={() => navigate(`/admin/knowledge/${doc.id}`)}
                        className={cn(
                          "group border-border/60 hover:bg-muted/40 flex cursor-pointer items-center gap-3.5 border-b px-3 py-3 transition-colors last:border-b-0",
                          doc.status === "pending" && "border-l-2 border-l-amber-500/60",
                        )}
                      >
                        <div className="min-w-0 flex-1">
                          <div className="truncate text-sm font-semibold tracking-tight">{doc.title}</div>
                          <div className="text-muted-foreground mt-0.5 truncate text-xs">
                            {doc.summary || doc.source || t("table.noSummary")}
                          </div>
                          <div className="text-muted-foreground/70 mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
                            <StatusBadge status={doc.status} processing={processing} />
                            <span className="text-border">·</span>
                            <span>{t(`scope.${doc.scope}`)}</span>
                            <span className="text-border">·</span>
                            <span className="font-mono">{doc.ownerId ? doc.ownerId.slice(0, 8) : "—"}</span>
                            <span className="text-border">·</span>
                            <span>
                              {t("detail.meta.sections")} {doc.outline.length}
                            </span>
                            <span className="text-border">·</span>
                            <span>{new Date(doc.updatedAt).toLocaleDateString()}</span>
                          </div>
                        </div>
                        <div className="flex shrink-0 items-center gap-1" onClick={(e) => e.stopPropagation()}>
                          {busy ? (
                            <Loader2 className="text-muted-foreground size-4 animate-spin" />
                          ) : (
                            <>
                              {doc.status !== "ready" && (
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  className="h-7 text-green-600 hover:text-green-600 dark:text-green-400"
                                  disabled={processing}
                                  onClick={() => void setStatus(doc.id, "ready")}
                                >
                                  <Send className="size-3.5" />
                                  {t("detail.publish")}
                                </Button>
                              )}
                              {doc.status !== "rejected" && (
                                <Button
                                  variant="ghost"
                                  size="icon"
                                  className="text-muted-foreground hover:text-destructive size-7"
                                  aria-label={t("detail.reject")}
                                  title={t("detail.reject")}
                                  onClick={() => void setStatus(doc.id, "rejected")}
                                >
                                  <CircleSlash className="size-3.5" />
                                </Button>
                              )}
                            </>
                          )}
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          </ScrollArea>
        </div>
      </div>
    </div>
  );
}
