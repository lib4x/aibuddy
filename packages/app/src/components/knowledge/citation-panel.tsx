import { useMemo } from "react";
import { ExternalLink, Loader2, TriangleAlert, X } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";

import type { KnowledgeDocument } from "@aibuddy/common";

import { MessageResponse } from "@/components/ai-elements/message";
import { Island } from "@/components/layout/island";
import { Button } from "@/components/ui/button";
import { useKnowledgeDocument } from "@/hooks/queries/use-knowledge";
import { useCitationPanelStore } from "@/stores/citation-panel-store";

import { FileTypeTile } from "./file-type-tile";
import { SourcePageViewer } from "./source-page-viewer";

/** A section's own Markdown (heading → next heading) — the fallback view for a text import. */
function sectionMarkdown(doc: KnowledgeDocument, anchor: string | null | undefined): string {
  if (!anchor) return doc.markdown;
  const i = doc.outline.findIndex((s) => s.anchor === anchor);
  if (i < 0) return doc.markdown;
  const lines = doc.markdown.split("\n");
  return lines.slice(doc.outline[i].lineStart, doc.outline[i + 1]?.lineStart ?? lines.length).join("\n");
}

/**
 * Side panel for a knowledge citation — the cited page of the original (converted
 * scans) or the cited section (text imports), so a reader can check the answer
 * against the source in one click. Warns when the cited revision has since been
 * superseded: an old answer may quote a version no longer in force.
 */
export function CitationPanel() {
  const { t } = useTranslation("knowledge");
  const navigate = useNavigate();
  const target = useCitationPanelStore((s) => s.target);
  const close = useCitationPanelStore((s) => s.close);
  const { data: doc, isLoading, isError } = useKnowledgeDocument(target?.documentId ?? "");

  const section = useMemo(
    () => (doc && target?.section ? doc.outline.find((s) => s.anchor === target.section) : undefined),
    [doc, target?.section],
  );

  if (!target) return null;

  const identity = doc ? [doc.docNumber, doc.revision].filter(Boolean).join(" ") : null;
  const location = [
    target.page ? t("citation.page", { page: target.page }) : null,
    section ? `§${section.anchor} ${section.title.replace(/^\d+(\.\d+)*\s*/, "")}` : null,
  ]
    .filter(Boolean)
    .join(" · ");

  return (
    <Island className="flex w-96 shrink-0 flex-col">
      <div className="flex h-14 shrink-0 items-center gap-2.5 border-b px-4">
        <FileTypeTile filename={doc?.originalFile?.filename ?? doc?.source ?? "document.md"} className="size-8" />
        <div className="flex min-w-0 flex-1 flex-col">
          <span className="truncate text-sm font-medium">{doc?.title ?? target.label}</span>
          <span className="text-muted-foreground truncate text-xs">{identity || location || target.label}</span>
        </div>
        <Button
          variant="ghost"
          size="icon-sm"
          className="text-muted-foreground"
          aria-label={t("citation.close")}
          onClick={close}
        >
          <X className="size-4" />
        </Button>
      </div>

      {doc && (identity ? location : null) && (
        <div className="text-muted-foreground flex h-9 shrink-0 items-center border-b px-4 text-xs tabular-nums">
          {location}
        </div>
      )}
      {doc?.status === "superseded" && (
        <div className="flex items-start gap-2 border-b bg-amber-500/10 px-4 py-2.5 text-xs text-amber-700 dark:text-amber-300">
          <TriangleAlert className="mt-px size-3.5 shrink-0" />
          {t("citation.superseded")}
        </div>
      )}

      <div className="bg-well min-h-0 flex-1 overflow-hidden">
        {isLoading ? (
          <div className="flex h-full items-center justify-center">
            <Loader2 className="text-muted-foreground size-5 animate-spin" />
          </div>
        ) : isError || !doc ? (
          <p className="text-muted-foreground px-6 py-10 text-center text-sm">{t("citation.notFound")}</p>
        ) : doc.originalFile ? (
          <SourcePageViewer documentId={doc.id} file={doc.originalFile} page={target.page ?? 1} />
        ) : (
          <div className="font-prose h-full overflow-y-auto px-5 py-4 text-sm leading-7">
            <MessageResponse>{sectionMarkdown(doc, target.section)}</MessageResponse>
          </div>
        )}
      </div>

      {doc && (
        <div className="flex shrink-0 items-center gap-2 border-t px-3 py-2.5">
          <Button variant="outline" size="sm" onClick={() => navigate(`/settings/knowledge/${doc.id}`)}>
            <ExternalLink className="size-4" />
            {t("citation.open")}
          </Button>
        </div>
      )}
    </Island>
  );
}
