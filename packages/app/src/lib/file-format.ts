/**
 * 纯文件展示辅助 —— 文件名 / 大小格式化、扩展名、预览能力分类、类型图标。零副作用、
 * 无 IO,可被任意层引用。聊天流里「绑在消息上的文件」的两种来源(用户上传的入站文件、
 * agent 交付的出站文件)共用同一套图标与格式化,是它们视觉一致的基础。
 *
 * 带鉴权 / 网络的部分(下载、object URL)不在这里 —— 见 tools/components/artifact-utils.ts。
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
  Presentation,
} from "lucide-react";

/** 字节数 → 可读大小 */
export function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** 路径 → 文件名(兼容 / 与 \\ 分隔) */
export function fileBasename(path: string): string {
  const segments = path.replace(/\\/g, "/").split("/").filter(Boolean);
  return segments[segments.length - 1] || path;
}

/** 文件扩展名(小写,无点);无扩展名返回 "" */
export function fileExt(filename: string): string {
  const dot = filename.lastIndexOf(".");
  return dot >= 0 ? filename.slice(dot + 1).toLowerCase() : "";
}

/**
 * 面板预览能力分类。markdown 走富文本预览、html 走沙箱 iframe 的浏览器式渲染、image 走
 * <img> 预览,其余(其他二进制 / 暂未支持的文本类型)回退到下载卡。随支持类型增加,在此
 * 扩展分支 —— 调用方按 kind 派发。
 */
export type FilePreviewKind = "markdown" | "html" | "image" | "unsupported";

const IMAGE_EXTS = new Set(["png", "jpg", "jpeg", "gif", "webp", "svg", "bmp", "ico", "avif"]);

export function previewKind(filename: string): FilePreviewKind {
  const ext = fileExt(filename);
  if (ext === "md" || ext === "markdown") return "markdown";
  if (ext === "html" || ext === "htm") return "html";
  if (IMAGE_EXTS.has(ext)) return "image";
  return "unsupported";
}

/**
 * 扩展名 → 文件类型图标(lucide),供 chip / 预览 header 复用。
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
  // presentations
  ppt: Presentation,
  pptx: Presentation,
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
  return EXT_ICON[fileExt(filename)] ?? File;
}

/**
 * 文件类型「族」——lucide 是单线通用图标集,刻意不含 Word/Excel/PDF 等品牌标,单靠字形
 * (md/pdf/doc/docx 全是 FileText)分不出类型。于是补一层**类型色**:按 office 惯例给族着色
 * (Word 蓝 / Excel 绿 / PPT 橙 / PDF 红 …),字形保底、颜色区分。返回稳定的族 key,由 UI 层
 * 映射到 `file-*` 色 utility(见 tailwind-theme.css 的 file 分类色板 + complete.tsx 的 tile)。
 * 与 fileTypeIcon(字形)正交,同源于扩展名。
 */
export type FileTypeColor = "word" | "excel" | "ppt" | "pdf" | "md" | "code" | "image" | "archive" | "json" | "default";

const EXT_COLOR: Record<string, FileTypeColor> = {
  // documents
  doc: "word",
  docx: "word",
  // spreadsheets
  xls: "excel",
  xlsx: "excel",
  csv: "excel",
  tsv: "excel",
  // presentations
  ppt: "ppt",
  pptx: "ppt",
  // pdf
  pdf: "pdf",
  // markdown
  md: "md",
  markdown: "md",
  // data
  json: "json",
  // images
  png: "image",
  jpg: "image",
  jpeg: "image",
  gif: "image",
  svg: "image",
  webp: "image",
  bmp: "image",
  ico: "image",
  avif: "image",
  // archives
  zip: "archive",
  tar: "archive",
  gz: "archive",
  rar: "archive",
  "7z": "archive",
  // markup / config / code
  yaml: "code",
  yml: "code",
  toml: "code",
  xml: "code",
  html: "code",
  css: "code",
  scss: "code",
  js: "code",
  jsx: "code",
  ts: "code",
  tsx: "code",
  py: "code",
  go: "code",
  rs: "code",
  java: "code",
  c: "code",
  cpp: "code",
  h: "code",
  cs: "code",
  rb: "code",
  php: "code",
  sh: "code",
  bash: "code",
  sql: "code",
};

/** 文件名 → 类型色族;未知扩展名(含纯文本 txt/log)回退到中性 default。 */
export function fileTypeColor(filename: string): FileTypeColor {
  return EXT_COLOR[fileExt(filename)] ?? "default";
}

/**
 * 类型色族 → 字形 / 类型标签的文字色 utility(全字面量,Tailwind JIT 可静态收集)。**颜色只落在
 * 字形与类型标签**,图标底统一中性——靠 office 惯例色区分类型(lucide 单线字形分不出)。complete
 * 交付卡与 task 子代理卡共用同一处映射,保证交付物图标着色一致(≥2 caller 的真实共享)。
 */
export const FILE_GLYPH_CLASS: Record<FileTypeColor, string> = {
  word: "text-file-word",
  excel: "text-file-excel",
  ppt: "text-file-ppt",
  pdf: "text-file-pdf",
  md: "text-file-md",
  code: "text-file-code",
  image: "text-file-image",
  archive: "text-file-archive",
  json: "text-file-json",
  default: "text-file-default",
};

/** basename → { 语幹, 拓展名 }。拓展名带前导点、常驻不截;dotfile(如 `.env`)整体作语幹。 */
export function splitFileName(path: string): { stem: string; ext: string } {
  const base = fileBasename(path);
  const dot = base.lastIndexOf(".");
  return dot > 0 ? { stem: base.slice(0, dot), ext: base.slice(dot) } : { stem: base, ext: "" };
}
