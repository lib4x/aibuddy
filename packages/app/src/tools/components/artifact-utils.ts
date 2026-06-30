/**
 * 共享的 artifact 工具 —— complete 交付物在 inline 卡片(complete.tsx)与
 * workspace 预览面板(complete-panel.tsx)之间复用的纯逻辑:文件名/大小格式化、
 * 预览能力分类、下载触发。两处不再各自重复一份。
 */

import type { LucideIcon } from "lucide-react";
import {
  File,
  FileArchive,
  FileAudio,
  FileCode,
  FileImage,
  FileJson,
  FileSpreadsheet,
  FileText,
  FileVideo,
} from "lucide-react";

import { getAuthToken } from "@/api/auth-token";

/** 字节数 → 可读大小 */
export function formatArtifactSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** 路径 → 文件名(兼容 / 与 \\ 分隔) */
export function artifactBasename(path: string): string {
  const segments = path.replace(/\\/g, "/").split("/").filter(Boolean);
  return segments[segments.length - 1] || path;
}

/** 文件扩展名(小写,无点);无扩展名返回 "" */
export function artifactExt(filename: string): string {
  const dot = filename.lastIndexOf(".");
  return dot >= 0 ? filename.slice(dot + 1).toLowerCase() : "";
}

/**
 * 面板预览能力分类。当前仅 markdown 走富文本预览,其余(二进制 / 暂未支持的文本类型)
 * 回退到下载卡。随支持类型增加,在此扩展 "text" / "image" 等分支 —— 调用方按 kind 派发。
 */
export type ArtifactPreviewKind = "markdown" | "unsupported";

export function previewKind(filename: string): ArtifactPreviewKind {
  const ext = artifactExt(filename);
  return ext === "md" || ext === "markdown" ? "markdown" : "unsupported";
}

/**
 * 扩展名 → 文件类型图标(lucide),供 OS 文件窗口风的预览 header / 标签复用。
 * 这是"展示该文件是什么类型"的纯映射,与 previewKind(能否富文本预览)正交。
 */
const EXT_ICON: Record<string, LucideIcon> = {
  // documents / text
  md: FileText,
  markdown: FileText,
  txt: FileText,
  rst: FileText,
  log: FileText,
  pdf: FileText,
  doc: FileText,
  docx: FileText,
  // data
  json: FileJson,
  // markup / config / code
  yaml: FileCode,
  yml: FileCode,
  toml: FileCode,
  xml: FileCode,
  html: FileCode,
  css: FileCode,
  scss: FileCode,
  js: FileCode,
  jsx: FileCode,
  ts: FileCode,
  tsx: FileCode,
  py: FileCode,
  go: FileCode,
  rs: FileCode,
  java: FileCode,
  c: FileCode,
  cpp: FileCode,
  h: FileCode,
  cs: FileCode,
  rb: FileCode,
  php: FileCode,
  sh: FileCode,
  bash: FileCode,
  sql: FileCode,
  // images
  png: FileImage,
  jpg: FileImage,
  jpeg: FileImage,
  gif: FileImage,
  svg: FileImage,
  webp: FileImage,
  bmp: FileImage,
  ico: FileImage,
  avif: FileImage,
  // spreadsheets
  csv: FileSpreadsheet,
  tsv: FileSpreadsheet,
  xlsx: FileSpreadsheet,
  xls: FileSpreadsheet,
  // archives
  zip: FileArchive,
  tar: FileArchive,
  gz: FileArchive,
  rar: FileArchive,
  "7z": FileArchive,
  // media
  mp4: FileVideo,
  mov: FileVideo,
  webm: FileVideo,
  avi: FileVideo,
  mkv: FileVideo,
  mp3: FileAudio,
  wav: FileAudio,
  flac: FileAudio,
  ogg: FileAudio,
  m4a: FileAudio,
};

/** 文件名 → 文件类型图标;未知扩展名回退到通用 File。 */
export function fileTypeIcon(filename: string): LucideIcon {
  return EXT_ICON[artifactExt(filename)] ?? File;
}

/**
 * 去掉沙箱工作区根前缀。complete 产物按约定是 workspace-absolute —— 云沙箱固定挂在
 * `/workspace`(见 complete.tool.ts 的路径约定),该根目录对用户是纯噪声,剥掉后路径
 * 回到相对视角,把展示焦点交还给文件名。本地 Node 沙箱的根是真实临时目录(无 `/workspace`
 * 标记),不命中此处,由 header 的祖先折叠(… › 末级目录 › 文件名)兜底。
 */
export function stripSandboxRoot(path: string): string {
  return path.replace(/^[/\\]*workspace[/\\]+/i, "");
}

/**
 * 从沙箱路径下载文件:请求任务 artifact 接口并触发浏览器下载。失败抛 Error,
 * 由调用方 toast 一条已翻译的提示(本函数不产出 user-facing 文案)。
 *
 * 注:走裸 HTTP(getAuthToken),目前仅 web 生效;desktop 二进制下载是独立的待办缺口
 * (文本预览已通过 task:readArtifact IPC 双端打通)。
 */
export async function downloadArtifact(taskId: string, path: string, filename: string): Promise<void> {
  const url = `/api/tasks/${taskId}/artifact?path=${encodeURIComponent(path)}`;
  const token = getAuthToken();
  const headers: Record<string, string> = {};
  if (token) headers["Authorization"] = `Bearer ${token}`;

  const response = await fetch(url, { headers });
  if (!response.ok) {
    throw new Error(`artifact download failed: ${response.status}`);
  }

  const blob = await response.blob();
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
  URL.revokeObjectURL(a.href);
}
