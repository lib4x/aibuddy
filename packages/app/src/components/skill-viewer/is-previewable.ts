/**
 * Whitelist for in-page file preview. Anything outside this is shown as
 * disabled in the tree — the agent runtime may still read it via tool calls.
 */

const PREVIEWABLE_EXTENSIONS = new Set([
  ".md",
  ".txt",
  ".json",
  ".yaml",
  ".yml",
  ".toml",
  ".ts",
  ".js",
  ".tsx",
  ".jsx",
  ".py",
  ".sh",
  ".bash",
  ".css",
  ".html",
  ".xml",
  ".csv",
  ".sql",
  ".graphql",
  ".env",
  ".gitignore",
  ".editorconfig",
]);

const PREVIEWABLE_NAMES = new Set(["LICENSE", "README", "Makefile", "Dockerfile", "Procfile"]);

export function isPreviewable(fileName: string): boolean {
  if (PREVIEWABLE_NAMES.has(fileName)) return true;
  const dotIndex = fileName.lastIndexOf(".");
  if (dotIndex === -1) return false;
  return PREVIEWABLE_EXTENSIONS.has(fileName.slice(dotIndex).toLowerCase());
}
