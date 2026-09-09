"use client";

/**
 * Deliverable artifact preview — the shared content renderers behind BOTH the in-task
 * workspace panel (`deliverables-panel.tsx`) and the global /deliverables full-frame
 * sheet (`pages/deliverables/preview-sheet.tsx`). Dispatches on `previewKind`:
 *   image → <img> · markdown/html → rich preview + source toggle (html in sandbox iframe)
 *   · everything else → download-only fallback.
 *
 * Auth/network bits (blob object URL, text content fetch) come from the deliverables
 * client; pure display helpers (basename, icon, size) live in @/lib/file-format.
 */
import { useEffect, useState } from "react";
import { Download, FileText, FileWarning, RefreshCw } from "lucide-react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";

import type { DeliveryArtifactListItem } from "@aibuddy/common";

import { cn } from "@/lib/utils";
import { MessageResponse } from "@/components/ai-elements/message";
import { MaskScrollArea } from "@/components/ui/mask-scroll-area";
import { Skeleton } from "@/components/ui/skeleton";
import { useDeliverablesClient } from "@/context/service-context";
import type { DeliverablesClient } from "@/contracts/deliverables.contract";
import { useDeliverableContent } from "@/hooks/queries/use-deliverables";
import { artifactBasename, previewKind } from "@/tools/components/artifact-utils";

// ── Dispatcher ────────────────────────────────────────────────────────────────

export function ArtifactPreview({
  artifact,
  kind,
  sourceSummary,
}: {
  artifact: DeliveryArtifactListItem;
  kind: ReturnType<typeof previewKind>;
  sourceSummary: string | null;
}) {
  if (kind === "image") return <ImagePreview artifact={artifact} />;
  if (kind === "unsupported") return <UnsupportedPreview artifact={artifact} />;
  return <DocPreview artifact={artifact} kind={kind} sourceSummary={sourceSummary} />;
}

function DocPreview({
  artifact,
  kind,
  sourceSummary,
}: {
  artifact: DeliveryArtifactListItem;
  kind: "markdown" | "html";
  sourceSummary: string | null;
}) {
  const { t } = useTranslation("task");
  const [viewMode, setViewMode] = useState<"preview" | "source">("preview");
  const { data, isLoading, isError, refetch } = useDeliverableContent(artifact.id);
  const name = artifactBasename(artifact.path);
  const htmlPreview = kind === "html" && viewMode === "preview";

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex shrink-0 items-center justify-between gap-2 px-3 py-1.5">
        {sourceSummary ? (
          <span className="text-muted-foreground/70 min-w-0 truncate text-xs">{sourceSummary}</span>
        ) : (
          <span />
        )}
        <div className="bg-muted flex shrink-0 gap-0.5 rounded-md p-0.5 text-xs select-none">
          {(["preview", "source"] as const).map((m) => (
            <button
              key={m}
              type="button"
              onClick={() => setViewMode(m)}
              className={cn(
                "cursor-pointer rounded px-2 py-0.5 transition-colors",
                viewMode === m
                  ? "bg-background text-foreground shadow-sm"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              {t(`workspace.artifact.viewMode.${m}`)}
            </button>
          ))}
        </div>
      </div>

      {data?.truncated && (
        <div className="text-muted-foreground/60 border-border/60 shrink-0 border-b px-4 py-1 text-xs">
          {t("workspace.artifact.truncated")}
        </div>
      )}

      {isLoading ? (
        <PreviewSkeleton kind="document" />
      ) : isError ? (
        <Placeholder icon={FileWarning} tone="destructive" title={t("workspace.artifact.loadFailed")} subtext={name}>
          <PlaceholderAction icon={RefreshCw} label={t("workspace.artifact.retry")} onClick={() => void refetch()} />
          <DownloadAction artifact={artifact} />
        </Placeholder>
      ) : data ? (
        htmlPreview ? (
          <iframe
            title={name}
            sandbox="allow-scripts"
            srcDoc={data.content}
            className="min-h-0 flex-1 border-0 bg-white"
          />
        ) : (
          <MaskScrollArea className="min-h-0 flex-1">
            {/* Full content width (no centered cap) — fills the wide full-screen sheet; a no-op
                in the narrow in-task panel where content already spans the column. */}
            <div className="px-6 py-4">
              {viewMode === "preview" ? (
                <MessageResponse className="text-sm">{data.content}</MessageResponse>
              ) : (
                <pre className="text-foreground/80 font-mono text-xs leading-relaxed break-words whitespace-pre-wrap">
                  {data.content}
                </pre>
              )}
            </div>
          </MaskScrollArea>
        )
      ) : null}
    </div>
  );
}

function useObjectUrl(id: string) {
  const client = useDeliverablesClient();
  const [url, setUrl] = useState<string | null>(null);
  const [isError, setIsError] = useState(false);
  useEffect(() => {
    let objectUrl: string | null = null;
    let cancelled = false;
    setUrl(null);
    setIsError(false);
    client
      .rawObjectUrl(id)
      .then((u) => {
        if (cancelled) {
          URL.revokeObjectURL(u);
          return;
        }
        objectUrl = u;
        setUrl(u);
      })
      .catch(() => {
        if (!cancelled) setIsError(true);
      });
    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [client, id]);
  return { url, isError };
}

function ImagePreview({ artifact }: { artifact: DeliveryArtifactListItem }) {
  const { t } = useTranslation("task");
  const { url, isError } = useObjectUrl(artifact.id);
  const name = artifactBasename(artifact.path);

  if (isError) {
    return (
      <Placeholder icon={FileWarning} tone="destructive" title={t("workspace.artifact.loadFailed")} subtext={name}>
        <DownloadAction artifact={artifact} />
      </Placeholder>
    );
  }
  return (
    <MaskScrollArea className="h-full min-h-0">
      <div className="flex min-h-full items-center justify-center p-4">
        {url ? (
          <img src={url} alt={name} className="max-w-full rounded-md object-contain shadow-sm" />
        ) : (
          <PreviewSkeleton kind="image" />
        )}
      </div>
    </MaskScrollArea>
  );
}

function PreviewSkeleton({ kind }: { kind: "document" | "image" }) {
  if (kind === "image") {
    return (
      <div className="flex h-full w-full flex-col gap-4 p-6">
        <Skeleton className="h-8 w-40 rounded-sm" />
        <Skeleton className="min-h-0 flex-1 rounded-md" />
        <div className="flex gap-2">
          <Skeleton className="h-2 w-24 rounded-sm" />
          <Skeleton className="h-2 w-16 rounded-sm" />
        </div>
      </div>
    );
  }

  return (
    // Flat, borderless — mirrors the real doc renderer (px-6 py-4 text, no card frame),
    // so the loading state doesn't flash a framed card that then disappears.
    <div className="flex h-full w-full flex-col gap-7 px-6 py-5">
      <Skeleton className="h-6 w-2/5 rounded-sm" />
      <div className="space-y-3">
        <Skeleton className="h-3.5 w-full rounded-sm" />
        <Skeleton className="h-3.5 w-11/12 rounded-sm" />
        <Skeleton className="h-3.5 w-4/5 rounded-sm" />
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <Skeleton className="h-24 rounded-md" />
        <Skeleton className="h-24 rounded-md" />
      </div>
      <div className="space-y-3">
        <Skeleton className="h-3.5 w-full rounded-sm" />
        <Skeleton className="h-3.5 w-10/12 rounded-sm" />
        <Skeleton className="h-3.5 w-7/12 rounded-sm" />
      </div>
      <div className="space-y-3">
        <Skeleton className="h-3.5 w-11/12 rounded-sm" />
        <Skeleton className="h-3.5 w-9/12 rounded-sm" />
      </div>
    </div>
  );
}

function UnsupportedPreview({ artifact }: { artifact: DeliveryArtifactListItem }) {
  const { t } = useTranslation("task");
  return (
    <Placeholder icon={FileText} title={t("workspace.artifact.unsupported")} subtext={artifactBasename(artifact.path)}>
      <DownloadAction artifact={artifact} />
    </Placeholder>
  );
}

// ── Download ──────────────────────────────────────────────────────────────────

export async function downloadDeliverable(client: DeliverablesClient, id: string, name: string): Promise<void> {
  const url = await client.rawObjectUrl(id);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  // Defer revoke — revoking synchronously after click can cancel the browser's (async) read of
  // the blob for larger files, aborting the download. A short delay lets the download hand off.
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export function DownloadLink({ artifact, className }: { artifact: DeliveryArtifactListItem; className?: string }) {
  const { t } = useTranslation("task");
  const client = useDeliverablesClient();
  return (
    <button
      type="button"
      className={cn("text-primary flex cursor-pointer items-center gap-1 font-semibold transition-colors", className)}
      onClick={() =>
        void downloadDeliverable(client, artifact.id, artifactBasename(artifact.path)).catch(() =>
          toast.error(t("workspace.artifact.downloadFailed")),
        )
      }
    >
      <Download className="size-3.5" />
      {t("workspace.artifact.download")}
    </button>
  );
}

function DownloadAction({ artifact }: { artifact: DeliveryArtifactListItem }) {
  const { t } = useTranslation("task");
  const client = useDeliverablesClient();
  return (
    <PlaceholderAction
      icon={Download}
      label={t("workspace.artifact.download")}
      onClick={() =>
        void downloadDeliverable(client, artifact.id, artifactBasename(artifact.path)).catch(() =>
          toast.error(t("workspace.artifact.downloadFailed")),
        )
      }
    />
  );
}

// ── Placeholder ───────────────────────────────────────────────────────────────

export function PlaceholderAction({
  icon: Icon,
  label,
  onClick,
}: {
  icon: typeof Download;
  label: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="border-border/60 text-muted-foreground hover:text-foreground hover:bg-muted flex cursor-pointer items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs transition-colors"
    >
      <Icon className="size-3.5" />
      {label}
    </button>
  );
}

export function Placeholder({
  icon: Icon,
  title,
  subtext,
  tone = "muted",
  children,
}: {
  icon: typeof FileText;
  title: string;
  subtext?: string;
  tone?: "muted" | "destructive";
  children?: React.ReactNode;
}) {
  return (
    <div className="flex h-full flex-col items-center justify-center gap-3 px-6 py-16 text-center">
      <div
        className={cn(
          "flex size-12 items-center justify-center rounded-full",
          tone === "destructive" ? "bg-destructive/10 text-destructive/70" : "bg-muted text-muted-foreground/50",
        )}
      >
        <Icon className="size-6" />
      </div>
      <div className="flex flex-col gap-1">
        <div className="text-foreground/80 text-sm">{title}</div>
        {subtext && <div className="text-muted-foreground/60 font-mono text-xs break-all">{subtext}</div>}
      </div>
      {children && <div className="mt-1 flex items-center gap-2">{children}</div>}
    </div>
  );
}
