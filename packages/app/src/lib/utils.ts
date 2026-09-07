import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

import { INTERRUPTED_TOOL_ERROR_TEXT, type AppToolPart } from "@aibuddy/common";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

/** Truncate string with ellipsis. */
export function truncate(s: string, max: number): string {
  return s.length > max ? s.slice(0, max - 1) + "…" : s;
}

/**
 * Decode stray `\uXXXX` escape sequences some models emit when they over-escape
 * non-ASCII inside tool-call JSON arguments. A field that should read "已核实…"
 * arrives double-escaped (`\\u5df2…` in the JSON), so the SDK parses it to the
 * literal 6-char text `已`, which then renders verbatim in the UI.
 *
 * Scope: apply ONLY to short, model-authored prose fields (plan evidence/titles,
 * summaries, labels, questions). NEVER apply to file contents or command output —
 * those may legitimately contain literal backslash-u text (code, logs) that must
 * survive intact. Unicode-only by design: over-escaping targets non-ASCII, so we
 * leave `\n` / `\t` / `\"` alone to avoid mangling deliberate text.
 */
export function decodeModelText(text: string): string {
  if (!text.includes("\\u")) return text;
  return text.replace(/\\u([0-9a-fA-F]{4})/g, (_, hex: string) => String.fromCharCode(parseInt(hex, 16)));
}

/** Human-readable byte size. */
export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const units = ["KB", "MB", "GB"];
  let n = bytes / 1024;
  let i = 0;
  while (n >= 1024 && i < units.length - 1) {
    n /= 1024;
    i++;
  }
  return `${n.toFixed(n < 10 ? 1 : 0)} ${units[i]}`;
}

/** Human-readable elapsed seconds. */
export function humanDelay(seconds: number): string {
  if (seconds < 60) return `${Math.round(seconds)}s`;
  if (seconds < 3600) return `${Math.round(seconds / 60)}m`;
  return `${(seconds / 3600).toFixed(1)}h`;
}

/** Tool part status flags — single source for the pending/error/done checks duplicated across mappers and primitives. */
export function getToolStatus(part: AppToolPart) {
  // A preliminary tool-output (state "output-available" + preliminary: true) is a chunkMs heartbeat
  // from a streaming tool's async generator, NOT completion — treat it as still pending so live views,
  // spinners, and auto-scroll persist until the real final output arrives. See ai-sdk/stream-timeouts.
  const preliminary = part.state === "output-available" && part.preliminary === true;
  // A user/parent Stop terminalizes in-flight tools as `output-error` carrying the
  // sentinel "Cancelled" text (see terminatePendingToolParts). That's a
  // cancellation, not a failure — flag it separately so views render it neutrally
  // instead of as a loud error. Kept out of `isError` so every error-styled
  // surface (icon / text / bg) skips it.
  const isCancelled =
    part.state === "output-error" && (part as { errorText?: string }).errorText === INTERRUPTED_TOOL_ERROR_TEXT;
  return {
    isPending: part.state === "input-streaming" || part.state === "input-available" || preliminary,
    isError: (part.state === "output-error" || part.state === "output-denied") && !isCancelled,
    isCancelled,
    isDone: part.state === "output-available" && !preliminary,
  };
}

/**
 * Build a full URL for a static asset hosted on CDN (R2).
 * Falls back to local path when VITE_ASSETS_URL is not set.
 */
export function assetUrl(path: string): string {
  const base = import.meta.env.AIBUDDY_ASSETS_URL || "";
  return `${base}${path.startsWith("/") ? path : `/${path}`}`;
}

const RENDERABLE_EXTENSIONS = [
  "js",
  "jsx",
  "ts",
  "tsx",
  "md",
  "json",
  "css",
  "html",
  "py",
  "sh",
  "yml",
  "yaml",
  "sql",
  "go",
  "rust",
  "rs",
  "c",
  "cpp",
  "java",
  "txt",
  "xml",
  "toml",
  "ini",
  "conf",
  "log",
];

export function getLanguageByPath(path: string | undefined): string {
  if (!path) return "";
  const ext = path.split(".").pop()?.toLowerCase();
  const map: Record<string, string> = {
    js: "javascript",
    jsx: "jsx",
    ts: "typescript",
    tsx: "tsx",
    md: "markdown",
    json: "json",
    css: "css",
    html: "html",
    py: "python",
    sh: "shell",
    yml: "yaml",
    yaml: "yaml",
    sql: "sql",
    go: "go",
    rust: "rust",
    rs: "rust",
    c: "c",
    cpp: "cpp",
    java: "java",
  };
  return map[ext || ""] || "";
}

export function isRenderablePath(path: string | undefined): boolean {
  if (!path) return false;
  const ext = path.split(".").pop()?.toLowerCase() || "";
  return RENDERABLE_EXTENSIONS.includes(ext);
}

/** 已知 sandbox workspace root 前缀,按特异性排序。命中即剥成 workspace 相对路径。 */
const SANDBOX_ROOT_PATTERNS: RegExp[] = [
  /^.*?\/aibuddy-sandbox\/[^/]+\//, // Node: <home>/aibuddy-sandbox/<sandboxId>/
  /^\/home\/user\//, // E2B 默认 workspace
  /^\/workspace\/user\//, // Daytona 默认 workspace
];

/**
 * 展示用路径缩短 —— 把 sandbox 绝对路径剥成 workspace 相对路径,供旁白行 / 工具头展示。
 *
 * **纯展示层,纯客户端启发式。** 不碰 tool output 里的 `data.path`:那是模型的回读锚点
 * (compaction 永久保留),必须保持绝对。这里只决定 operator 在 UI 看到什么 —— workspace
 * root(sandbox 挂载点)对 operator 是引擎噪声,剥掉;workspace 内的目录结构是有用信息,保留
 * (不退到 basename,否则 src/a.md 与 tests/a.md 撞名)。
 *
 *   C:\Users\me\aibuddy-sandbox\<id>\src\a.md → src/a.md
 *   /home/user/report.md                      → report.md
 *   /workspace/user/a/b.md                     → a/b.md
 *   /report.md (subagent scoped 根视角)        → report.md
 *   自定义 NODE_SANDBOX_WORKSPACE 绝对路径      → 原样(不猜该剥多少,只去前导斜杠)
 */
export function toDisplayPath(path: string | undefined): string {
  if (!path) return "";
  const posix = path.replace(/\\/g, "/");
  for (const re of SANDBOX_ROOT_PATTERNS) {
    if (re.test(posix)) return posix.replace(re, "");
  }
  // 未命中已知 root 的绝对路径(含 subagent 的 "/x" 视角根):去前导斜杠呈现为相对。
  return posix.replace(/^\/+/, "");
}
