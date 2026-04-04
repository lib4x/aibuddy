import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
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
