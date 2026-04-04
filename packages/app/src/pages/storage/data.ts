// -- File type config --------------------------------------------------------

import { File, FileArchive, FileCode, FileImage, FileText, FileVideo } from "lucide-react";
import type { LucideIcon } from "lucide-react";

import { assetUrl } from "@/lib/utils";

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

export function formatBytes(bytes: number, decimals = 1): string {
  if (bytes === 0) return "0 B";
  const k = 1024;
  const sizes = ["B", "KB", "MB", "GB", "TB"];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return `${parseFloat((bytes / Math.pow(k, i)).toFixed(decimals))} ${sizes[i]}`;
}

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

// -- Mock data ---------------------------------------------------------------

export const mockFiles: StorageFile[] = [
  // Task 1
  {
    id: "f1",
    name: "login-spec.pdf",
    fileType: "document",
    mimeType: "application/pdf",
    size: 2457600,
    updatedAt: Date.parse("2024-02-10"),
    taskId: "task-1",
    taskName: "\u91CD\u6784\u767B\u5F55\u6A21\u5757",
    category: "input",
  },
  {
    id: "f2",
    name: "auth-flow.png",
    fileType: "image",
    mimeType: "image/png",
    size: 485376,
    updatedAt: Date.parse("2024-02-10"),
    taskId: "task-1",
    taskName: "\u91CD\u6784\u767B\u5F55\u6A21\u5757",
    category: "input",
    thumbnailUrl: assetUrl("images/objects/object-1.jpg"),
  },
  {
    id: "f3",
    name: "login.tsx",
    fileType: "code",
    mimeType: "text/typescript",
    size: 4820,
    updatedAt: Date.parse("2024-02-11"),
    taskId: "task-1",
    taskName: "\u91CD\u6784\u767B\u5F55\u6A21\u5757",
    category: "output",
  },
  {
    id: "f4",
    name: "auth.service.ts",
    fileType: "code",
    mimeType: "text/typescript",
    size: 3200,
    updatedAt: Date.parse("2024-02-11"),
    taskId: "task-1",
    taskName: "\u91CD\u6784\u767B\u5F55\u6A21\u5757",
    category: "output",
  },
  {
    id: "f5",
    name: "auth.test.ts",
    fileType: "code",
    mimeType: "text/typescript",
    size: 6100,
    updatedAt: Date.parse("2024-02-11"),
    taskId: "task-1",
    taskName: "\u91CD\u6784\u767B\u5F55\u6A21\u5757",
    category: "output",
  },

  // Task 2
  {
    id: "f6",
    name: "user-data-2024.csv",
    fileType: "document",
    mimeType: "text/csv",
    size: 15728640,
    updatedAt: Date.parse("2024-02-08"),
    taskId: "task-2",
    taskName: "\u5206\u6790\u7528\u6237\u7559\u5B58\u6570\u636E",
    category: "input",
  },
  {
    id: "f7",
    name: "retention-chart.png",
    fileType: "image",
    mimeType: "image/png",
    size: 245760,
    updatedAt: Date.parse("2024-02-09"),
    taskId: "task-2",
    taskName: "\u5206\u6790\u7528\u6237\u7559\u5B58\u6570\u636E",
    category: "output",
    thumbnailUrl: assetUrl("images/objects/object-2.jpg"),
  },
  {
    id: "f8",
    name: "cohort-analysis.png",
    fileType: "image",
    mimeType: "image/png",
    size: 312000,
    updatedAt: Date.parse("2024-02-09"),
    taskId: "task-2",
    taskName: "\u5206\u6790\u7528\u6237\u7559\u5B58\u6570\u636E",
    category: "output",
    thumbnailUrl: assetUrl("images/objects/object-3.jpg"),
  },
  {
    id: "f9",
    name: "report.md",
    fileType: "document",
    mimeType: "text/markdown",
    size: 8400,
    updatedAt: Date.parse("2024-02-09"),
    taskId: "task-2",
    taskName: "\u5206\u6790\u7528\u6237\u7559\u5B58\u6570\u636E",
    category: "output",
  },

  // Task 3
  {
    id: "f10",
    name: "openapi.yaml",
    fileType: "code",
    mimeType: "text/yaml",
    size: 24576,
    updatedAt: Date.parse("2024-02-12"),
    taskId: "task-3",
    taskName: "\u751F\u6210 API \u6587\u6863",
    category: "output",
  },
  {
    id: "f11",
    name: "api-docs.html",
    fileType: "code",
    mimeType: "text/html",
    size: 158720,
    updatedAt: Date.parse("2024-02-12"),
    taskId: "task-3",
    taskName: "\u751F\u6210 API \u6587\u6863",
    category: "output",
  },
  {
    id: "f12",
    name: "screenshot-api.png",
    fileType: "image",
    mimeType: "image/png",
    size: 1048576,
    updatedAt: Date.parse("2024-02-12"),
    taskId: "task-3",
    taskName: "\u751F\u6210 API \u6587\u6863",
    category: "output",
    thumbnailUrl: assetUrl("images/objects/object-4.jpg"),
  },

  // Task 4
  {
    id: "f13",
    name: "wireframe-v1.png",
    fileType: "image",
    mimeType: "image/png",
    size: 2097152,
    updatedAt: Date.parse("2024-02-05"),
    taskId: "task-4",
    taskName: "\u8BBE\u8BA1\u9996\u9875\u539F\u578B",
    category: "input",
    thumbnailUrl: assetUrl("images/objects/object-5.jpg"),
  },
  {
    id: "f14",
    name: "homepage.tsx",
    fileType: "code",
    mimeType: "text/typescript",
    size: 7800,
    updatedAt: Date.parse("2024-02-06"),
    taskId: "task-4",
    taskName: "\u8BBE\u8BA1\u9996\u9875\u539F\u578B",
    category: "output",
  },
  {
    id: "f15",
    name: "hero-section.tsx",
    fileType: "code",
    mimeType: "text/typescript",
    size: 3400,
    updatedAt: Date.parse("2024-02-06"),
    taskId: "task-4",
    taskName: "\u8BBE\u8BA1\u9996\u9875\u539F\u578B",
    category: "output",
  },
  {
    id: "f16",
    name: "preview.mp4",
    fileType: "video",
    mimeType: "video/mp4",
    size: 52428800,
    updatedAt: Date.parse("2024-02-07"),
    taskId: "task-4",
    taskName: "\u8BBE\u8BA1\u9996\u9875\u539F\u578B",
    category: "output",
  },
];
