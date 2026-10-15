import { useMemo, useState } from "react";
import { ChevronRight, ExternalLink, Loader2, Lock } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";

import type { KnowledgeDocument } from "@aibuddy/common";

import { diffSections, type SectionChange, type SectionChangeKind } from "@/lib/knowledge";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { useKnowledgeRevisions } from "@/hooks/queries/use-knowledge";

import { StatusBadge } from "./status-badge";

const KIND_CLASS: Record<SectionChangeKind, string> = {
  added: "text-success",
  modified: "text-warning",
  removed: "text-destructive",
};

/** Effective window: this revision's date → the next newer revision's date (or open-ended). */
function effectiveRange(revisions: KnowledgeDocument[], i: number): { from: string | null; to: string | null } {
  const self = revisions[i];
  const newer = revisions
    .slice(0, i)
    .reverse()
    .find((r) => r.status === "ready" || r.status === "superseded");
  return { from: self.effectiveDate, to: self.status === "superseded" ? (newer?.effectiveDate ?? null) : null };
}

/**
 * Revision history of one controlled document — a timeline of every revision
 * sharing its document number (newest first) beside the selected revision's
 * section-level changes against the one before it. Superseded revisions stay
 * readable for audit; only the current one is agent-visible.
 */
export function RevisionHistory({
  document: doc,
  basePath,
  compact = false,
}: {
  document: KnowledgeDocument;
  basePath: string;
  compact?: boolean;
}) {
  const { t } = useTranslation("knowledge");
  const navigate = useNavigate();
  const { data: revisions = [], isLoading } = useKnowledgeRevisions(doc.id, Boolean(doc.docNumber));
  const [selectedId, setSelectedId] = useState(doc.id);
  const [openAnchor, setOpenAnchor] = useState<string | null>(null);

  const index = Math.max(
    0,
    revisions.findIndex((r) => r.id === selectedId),
  );
  const selected = revisions[index];
  const previous = revisions.slice(index + 1).find((r) => r.markdown);
  const changes = useMemo(() => (selected && previous ? diffSections(previous, selected) : []), [selected, previous]);

  if (!doc.docNumber) {
    return (
      <p className="text-muted-foreground mx-auto max-w-2xl px-6 py-12 text-sm leading-relaxed">
        {t("versions.uncontrolled")}
      </p>
    );
  }
  if (isLoading || !selected) {
    return (
      <div className="flex h-40 items-center justify-center">
        <Loader2 className="text-muted-foreground size-5 animate-spin" />
      </div>
    );
  }

  const count = (kind: SectionChangeKind) => changes.filter((c) => c.kind === kind).length;
  const range = effectiveRange(revisions, index);

  return (
    <div className={cn("flex min-h-0 flex-1", compact && "flex-col overflow-y-auto sm:flex-row sm:overflow-hidden")}>
      <aside
        className={cn(
          "w-80 shrink-0 overflow-y-auto border-r px-4 py-5",
          compact && "max-h-52 w-full border-r-0 border-b px-0 sm:max-h-none sm:w-52 sm:border-r sm:border-b-0 sm:px-3",
        )}
      >
        <div className="mb-4 flex flex-col gap-1 px-1">
          <span className="font-mono text-sm font-medium">{doc.docNumber}</span>
          <span className="text-muted-foreground text-xs">{t("review.docNumberHint")}</span>
        </div>
        <ol className="flex flex-col">
          {revisions.map((r, i) => {
            const current = r.status === "ready";
            const rr = effectiveRange(revisions, i);
            return (
              <li key={r.id} className="flex gap-3 pb-4">
                {/* node + connector to the next (older) revision */}
                <span className="relative flex w-5 shrink-0 justify-center">
                  <span
                    className={cn(
                      "relative z-10 mt-3.5 size-3.5 rounded-full",
                      current ? "bg-success" : "bg-background border-2",
                    )}
                  />
                  {i < revisions.length - 1 && <span className="bg-border absolute top-7 -bottom-4 w-px" />}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setSelectedId(r.id);
                    setOpenAnchor(null);
                  }}
                  className={cn(
                    "flex min-w-0 flex-1 flex-col gap-1 rounded-lg border px-3.5 py-3 text-left transition-colors",
                    r.id === selected.id ? "border-foreground/40 bg-accent/40" : "hover:bg-accent/30",
                  )}
                >
                  <span className="flex items-center justify-between gap-2">
                    <span className="font-mono text-sm font-medium">{r.revision ?? "—"}</span>
                    <StatusBadge status={r.status} label={current ? t("versions.current") : undefined} />
                  </span>
                  <span className="text-muted-foreground text-xs tabular-nums">
                    {rr.from
                      ? rr.to
                        ? t("versions.range", { from: rr.from, to: rr.to })
                        : t("versions.effective", { date: rr.from })
                      : t("versions.noDate")}
                  </span>
                  <span className="text-muted-foreground text-xs">
                    {current ? t("versions.agentVisible") : t("versions.agentHidden")}
                  </span>
                </button>
              </li>
            );
          })}
        </ol>
      </aside>

      <div className={cn("min-w-0 flex-1 overflow-y-auto", compact && "shrink-0 overflow-visible sm:overflow-y-auto")}>
        <div className="mx-auto flex max-w-3xl flex-col gap-6 px-8 py-7">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <h2 className="font-mono text-lg font-semibold">{selected.revision ?? "—"}</h2>
              <StatusBadge
                status={selected.status}
                label={selected.status === "ready" ? t("versions.current") : undefined}
              />
            </div>
            {selected.id !== doc.id && (
              <Button variant="outline" size="sm" onClick={() => navigate(`${basePath}/${selected.id}`)}>
                <ExternalLink className="size-4" />
                {t("versions.open")}
              </Button>
            )}
          </div>

          <dl className="grid grid-cols-3 overflow-hidden rounded-lg border text-sm">
            <div className="flex flex-col gap-0.5 border-r px-4 py-3">
              <dt className="text-muted-foreground text-xs">{t("versions.rangeLabel")}</dt>
              <dd className="tabular-nums">
                {range.from ? (range.to ? t("versions.range", { from: range.from, to: range.to }) : range.from) : "—"}
              </dd>
            </div>
            <div className="flex flex-col gap-0.5 border-r px-4 py-3">
              <dt className="text-muted-foreground text-xs">{t("versions.sourceLabel")}</dt>
              <dd className="truncate">
                {selected.originalFile?.filename ?? selected.source ?? "—"}
                {selected.conversion?.pageCount
                  ? ` · ${t("library.pages", { count: selected.conversion.pageCount })}`
                  : ""}
              </dd>
            </div>
            <div className="flex flex-col gap-0.5 px-4 py-3">
              <dt className="text-muted-foreground text-xs">{t("versions.agentLabel")}</dt>
              <dd>{selected.status === "ready" ? t("versions.agentVisible") : t("versions.agentHidden")}</dd>
            </div>
          </dl>

          {selected.status === "superseded" && (
            <div className="bg-muted text-muted-foreground flex items-center gap-2 rounded-lg px-3 py-2.5 text-xs">
              <Lock className="size-3.5 shrink-0" />
              {t("versions.readonly")}
            </div>
          )}

          {previous ? (
            <section className="flex flex-col gap-2">
              <div className="flex items-center justify-between gap-3">
                <h3 className="text-sm font-semibold">
                  {t("versions.changesSince", { previous: previous.revision ?? "—" })}
                </h3>
                <span className="text-muted-foreground text-xs tabular-nums">
                  {t("versions.counts", {
                    added: count("added"),
                    modified: count("modified"),
                    removed: count("removed"),
                  })}
                </span>
              </div>
              {changes.length === 0 ? (
                <p className="text-muted-foreground rounded-lg border border-dashed px-4 py-6 text-center text-sm">
                  {t("versions.noChanges")}
                </p>
              ) : (
                <>
                  <ul className="overflow-hidden rounded-lg border">
                    {changes.map((c) => (
                      <ChangeRow
                        key={`${c.kind}:${c.anchor}`}
                        change={c}
                        open={openAnchor === c.anchor}
                        onToggle={() => setOpenAnchor((a) => (a === c.anchor ? null : c.anchor))}
                      />
                    ))}
                  </ul>
                  <p className="text-muted-foreground text-xs">{t("versions.expandHint")}</p>
                </>
              )}
            </section>
          ) : (
            <p className="text-muted-foreground rounded-lg border border-dashed px-4 py-8 text-center text-sm">
              {t("versions.first")}
            </p>
          )}
        </div>
      </div>
    </div>
  );
}

function ChangeRow({ change, open, onToggle }: { change: SectionChange; open: boolean; onToggle: () => void }) {
  const { t } = useTranslation("knowledge");
  const expandable = change.kind === "modified";
  return (
    <li className="border-b last:border-b-0">
      <button
        type="button"
        disabled={!expandable}
        onClick={onToggle}
        className="hover:bg-muted/40 flex w-full items-center gap-3 px-4 py-2.5 text-left text-sm disabled:hover:bg-transparent"
      >
        <span className={cn("w-9 shrink-0 text-xs font-medium", KIND_CLASS[change.kind])}>
          {t(`versions.${change.kind}`)}
        </span>
        <span className="min-w-0 flex-1 truncate">{change.title}</span>
        <span className="text-muted-foreground font-mono text-xs">{change.page ? `p.${change.page}` : "—"}</span>
        {expandable ? (
          <ChevronRight className={cn("text-muted-foreground size-4 transition-transform", open && "rotate-90")} />
        ) : (
          <span className="size-4" />
        )}
      </button>
      {expandable && open && (
        <div className="bg-muted/30 flex flex-col gap-1.5 border-t px-4 py-3 text-sm leading-6">
          <div className="flex gap-2">
            <span className="text-destructive w-4 shrink-0 font-mono text-xs leading-6">−</span>
            <span className="bg-destructive/10 decoration-destructive/60 rounded-sm px-1 line-through">
              {change.before}
            </span>
          </div>
          <div className="flex gap-2">
            <span className="text-success w-4 shrink-0 font-mono text-xs leading-6">+</span>
            <span className="bg-success/15 rounded-sm px-1">{change.after}</span>
          </div>
        </div>
      )}
    </li>
  );
}
