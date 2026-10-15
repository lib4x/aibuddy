// -- File type config --------------------------------------------------------

import { File, FileArchive, FileCode, FileImage, FileText, FileVideo } from "lucide-react";
import type { LucideIcon } from "lucide-react";

import type { DeliveryArtifactListItem, DeliveryHostKind } from "@aibuddy/common";

import { fileBasename } from "@/lib/file-format";

// -- File types --------------------------------------------------------------

export type FileCategory = "input" | "output";

export type FileType = "image" | "video" | "document" | "code" | "archive" | "other";
export type SortMode = "recent" | "name" | "size";

export interface StorageFile {
  id: string;
  name: string;
  fileType: FileType;
  mimeType: string;
  size: number;
  updatedAt: number;
  hostId: string;
  hostKind: DeliveryHostKind | null;
  /** Host display name — "" when the host is unnamed (gallery omits the source label). */
  source: string;
  category: FileCategory;
  thumbnailUrl?: string;
}

/** Per-type icon tint. The type tile's border + extension-mask are theme-driven (primary), not
 * per-type — only the icon carries the type color. */
export const FILE_TYPE_CONFIG: Record<FileType, { label: string; icon: LucideIcon; className: string }> = {
  image: { label: "Image", icon: FileImage, className: "text-blue-500" },
  video: { label: "Video", icon: FileVideo, className: "text-purple-500" },
  document: { label: "Document", icon: FileText, className: "text-green-500" },
  code: { label: "Code", icon: FileCode, className: "text-orange-500" },
  archive: { label: "Archive", icon: FileArchive, className: "text-amber-600" },
  other: { label: "File", icon: File, className: "text-muted-foreground" },
};

// -- Helpers -----------------------------------------------------------------

export function detectFileType(name: string): FileType {
  const ext = name.split(".").pop()?.toLowerCase() ?? "";
  if (["png", "jpg", "jpeg", "gif", "svg", "webp", "ico", "bmp", "avif"].includes(ext)) return "image";
  if (["mp4", "webm", "mov", "avi", "mkv"].includes(ext)) return "video";
  if (["pdf", "doc", "docx", "xls", "xlsx", "ppt", "pptx", "txt", "csv", "tsv", "md", "markdown"].includes(ext))
    return "document";
  if (
    [
      "ts",
      "tsx",
      "js",
      "jsx",
      "py",
      "go",
      "rs",
      "java",
      "html",
      "css",
      "json",
      "yaml",
      "yml",
      "toml",
      "sql",
      "sh",
    ].includes(ext)
  )
    return "code";
  if (["zip", "tar", "gz", "rar", "7z", "bz2"].includes(ext)) return "archive";
  return "other";
}

export { formatBytes } from "@/lib/utils";

// -- Deliverable → StorageFile ------------------------------------------------
// `complete` deliverables are outputs; inputs (user uploads) would map here later.

export function toStorageFile(a: DeliveryArtifactListItem): StorageFile {
  const name = fileBasename(a.path);
  return {
    id: a.id,
    name,
    fileType: detectFileType(name),
    mimeType: a.mediaType ?? "",
    size: a.size,
    updatedAt: a.lastDeliveredAt,
    hostId: a.hostId,
    hostKind: a.hostKind,
    source: a.hostTitle ?? "",
    category: "output",
  };
}

// -- By-task grouping (default /deliverables view) -----------------------------
// The delivery is the meaningful unit: a task shipped a set of files with a summary.
// One card per host (task/chat), sorted most-recent first; the card's summary is the
// latest delivery's, resolved from the file that shipped most recently.

export interface DeliveryTaskGroup {
  hostId: string;
  hostTitle: string | null;
  /** Which table the host resolved to — drives the task/channel badge + link target. */
  hostKind: DeliveryHostKind | null;
  /** Summary of the host's most recent delivery event. */
  summary: string | null;
  /** Epoch ms of the most recent file in this group. */
  latestAt: number;
  totalSize: number;
  files: DeliveryArtifactListItem[];
}

export function groupByTask(items: DeliveryArtifactListItem[], sort: SortMode = "recent"): DeliveryTaskGroup[] {
  const byHost = new Map<string, DeliveryArtifactListItem[]>();
  for (const a of items) {
    const arr = byHost.get(a.hostId) ?? [];
    arr.push(a);
    byHost.set(a.hostId, arr);
  }
  const groups: DeliveryTaskGroup[] = [];
  for (const [hostId, files] of byHost) {
    const sorted = [...files].sort((a, b) => b.lastDeliveredAt - a.lastDeliveredAt);
    const latest = sorted[0];
    groups.push({
      hostId,
      hostTitle: latest.hostTitle,
      hostKind: latest.hostKind,
      summary: latest.lastDeliverySummary,
      latestAt: latest.lastDeliveredAt,
      totalSize: sorted.reduce((s, a) => s + a.size, 0),
      files: sortArtifacts(files, sort),
    });
  }
  return groups.sort((a, b) => {
    if (sort === "name") return groupTitle(a).localeCompare(groupTitle(b));
    if (sort === "size") return b.totalSize - a.totalSize;
    return b.latestAt - a.latestAt;
  });
}

function groupTitle(group: DeliveryTaskGroup): string {
  return group.hostTitle || (group.summary ? firstSentence(group.summary) : fileBasename(group.files[0].path));
}

export function sortArtifacts(items: DeliveryArtifactListItem[], sort: SortMode): DeliveryArtifactListItem[] {
  return [...items].sort((a, b) => {
    if (sort === "name") return fileBasename(a.path).localeCompare(fileBasename(b.path));
    if (sort === "size") return b.size - a.size;
    return b.lastDeliveredAt - a.lastDeliveredAt;
  });
}

export function hostPath(kind: DeliveryHostKind | null, hostId: string): string | null {
  if (kind === "task") return `/tasks/${hostId}`;
  if (kind === "chat") return `/teams/${hostId}`;
  return null;
}

/**
 * First sentence / clause of a delivery summary, capped — used as a graceful title when the
 * host has no real name (never render a bare "untitled"). Splits on sentence enders (CJK + ASCII)
 * and trims trailing punctuation. Returns "" when there's nothing usable.
 */
export function firstSentence(summary: string, maxLen = 48): string {
  const trimmed = summary.trim();
  if (!trimmed) return "";
  const clause = trimmed.split(/(?<=[。！？.!?；;])\s*/)[0] ?? trimmed;
  const head = clause.length > maxLen ? clause.slice(0, maxLen).trimEnd() + "…" : clause;
  return head.replace(/[。！？.!?；;、,，\s]+$/, "");
}

// -- Relative time (i18n key + count; component resolves via t()) --------------

export function relativeTimeKey(ms: number, now: number): { key: string; count: number } {
  const diffSec = Math.max(0, Math.floor((now - ms) / 1000));
  if (diffSec < 60) return { key: "justNow", count: 0 };
  if (diffSec < 3600) return { key: "minutesAgo", count: Math.floor(diffSec / 60) };
  if (diffSec < 86400) return { key: "hoursAgo", count: Math.floor(diffSec / 3600) };
  return { key: "daysAgo", count: Math.floor(diffSec / 86400) };
}
