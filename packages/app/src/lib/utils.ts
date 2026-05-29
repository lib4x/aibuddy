import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

import type { ZapvolToolPart } from "@zapvol/common";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

/** Truncate string with ellipsis. */
export function truncate(s: string, max: number): string {
  return s.length > max ? s.slice(0, max - 1) + "…" : s;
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

/** Tool part status flags derived from `state` — single source for the pending/error/done checks duplicated across mappers and primitives. */
export function getToolStatus(state: ZapvolToolPart["state"]) {
  return {
    isPending: state === "input-streaming" || state === "input-available",
    isError: state === "output-error" || state === "output-denied",
    isDone: state === "output-available",
  };
}

/**
 * Build a full URL for a static asset hosted on CDN (R2).
 * Falls back to local path when VITE_ASSETS_URL is not set.
 */
export function assetUrl(path: string): string {
  const base = import.meta.env.ZAPVOL_ASSETS_URL || "";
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
