// -- File type config --------------------------------------------------------

import { File, FileArchive, FileCode, FileImage, FileText, FileVideo } from "lucide-react";
import type { LucideIcon } from "lucide-react";

import type { DeliveryArtifactListItem } from "@zapvol/common";

import { fileBasename } from "@/lib/file-format";

// -- File types --------------------------------------------------------------

export type FileCategory = "input" | "output";

export type FileType = "image" | "video" | "document" | "code" | "archive" | "other";

export interface StorageFile {
  id: string;
  name: string;
  fileType: FileType;
  mimeType: string;
  size: number;
  updatedAt: number;
  taskId: string;
  taskName: string;
  category: FileCategory;
  thumbnailUrl?: string;
}

export interface TaskGroup {
  taskId: string;
  taskName: string;
  fileCount: number;
}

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
  if (["png", "jpg", "jpeg", "gif", "svg", "webp", "ico", "bmp"].includes(ext)) return "image";
  if (["mp4", "webm", "mov", "avi", "mkv"].includes(ext)) return "video";
  if (["pdf", "doc", "docx", "xls", "xlsx", "ppt", "pptx", "txt", "csv", "md"].includes(ext)) return "document";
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

export function getTaskGroups(files: StorageFile[]): TaskGroup[] {
  const map = new Map<string, TaskGroup>();
  for (const f of files) {
    const existing = map.get(f.taskId);
    if (existing) {
      existing.fileCount++;
    } else {
      map.set(f.taskId, { taskId: f.taskId, taskName: f.taskName, fileCount: 1 });
    }
  }
  return Array.from(map.values());
}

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
    taskId: a.hostId,
    taskName: a.hostTitle ?? a.hostId,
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
  /** Summary of the host's most recent delivery event. */
  summary: string | null;
  /** Epoch ms of the most recent file in this group. */
  latestAt: number;
  totalSize: number;
  files: DeliveryArtifactListItem[];
}

export function groupByTask(items: DeliveryArtifactListItem[]): DeliveryTaskGroup[] {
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
      summary: latest.lastDeliverySummary,
      latestAt: latest.lastDeliveredAt,
      totalSize: sorted.reduce((s, a) => s + a.size, 0),
      files: sorted,
    });
  }
  return groups.sort((a, b) => b.latestAt - a.latestAt);
}

// -- Relative time (i18n key + count; component resolves via t()) --------------

export function relativeTimeKey(ms: number, now: number): { key: string; count: number } {
  const diffSec = Math.max(0, Math.floor((now - ms) / 1000));
  if (diffSec < 60) return { key: "justNow", count: 0 };
  if (diffSec < 3600) return { key: "minutesAgo", count: Math.floor(diffSec / 60) };
  if (diffSec < 86400) return { key: "hoursAgo", count: Math.floor(diffSec / 3600) };
  return { key: "daysAgo", count: Math.floor(diffSec / 86400) };
}
