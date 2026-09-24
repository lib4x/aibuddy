import { FileX2, Loader2 } from "lucide-react";
import { useTranslation } from "react-i18next";

import type { KnowledgeOriginalFile } from "@aibuddy/common";

import { useKnowledgeOriginalUrl } from "@/hooks/queries/use-knowledge";

type PreviewKind = "pdf" | "image" | null;

function previewKindOf(file: KnowledgeOriginalFile): PreviewKind {
  const name = file.filename.toLowerCase();
  if (file.mediaType === "application/pdf" || name.endsWith(".pdf")) return "pdf";
  if (file.mediaType.startsWith("image/") || /\.(png|jpe?g)$/.test(name)) return "image";
  return null;
}

/**
 * The uploaded original, positioned at one page — the left half of the review
 * workbench (and, later, the citation viewer). PDFs render in the browser's
 * built-in viewer, jumped to the page with the standard `#page=N` fragment
 * (zoom + search come for free, no pdf.js bundle); images render directly.
 */
export function SourcePageViewer({
  documentId,
  file,
  page,
}: {
  documentId: string;
  file: KnowledgeOriginalFile | null;
  page: number;
}) {
  const { t } = useTranslation("knowledge");
  const kind = file ? previewKindOf(file) : null;
  const { data: url, isLoading, isError } = useKnowledgeOriginalUrl(documentId, kind !== null);

  if (!file || !kind || isError) {
    return (
      <div className="text-muted-foreground flex h-full flex-col items-center justify-center gap-2 px-6 text-center text-sm">
        <FileX2 className="size-6 opacity-60" />
        {file ? t("review.sourceUnavailable") : t("review.sourceMissing")}
      </div>
    );
  }
  if (isLoading || !url) {
    return (
      <div className="flex h-full items-center justify-center">
        <Loader2 className="text-muted-foreground size-5 animate-spin" />
      </div>
    );
  }
  if (kind === "image") {
    return (
      <div className="h-full overflow-auto p-6">
        <img src={url} alt={file.filename} className="mx-auto max-w-full rounded-sm shadow-sm" />
      </div>
    );
  }
  return (
    <iframe
      // Re-key per page: some viewers ignore a fragment-only src change.
      key={page}
      title={file.filename}
      src={`${url}#page=${page}&view=FitH`}
      className="h-full w-full border-0"
    />
  );
}
