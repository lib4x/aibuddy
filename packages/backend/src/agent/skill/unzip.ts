/**
 * Unzip a skill bundle into a flat `SkillFile[]`.
 *
 * Why this lives in `@aibuddy/backend` (not apps/server):
 *   Server and (future) desktop both accept zip uploads. Desktop's IPC handler
 *   does the same buffer → SkillFile[] conversion before calling the same
 *   `skillService.uploadSkill`. Keeping it here means one set of zip-slip /
 *   size-limit rules in the codebase.
 *
 * Library choice — `fflate` over `adm-zip`:
 *   - active single-maintainer, no backlog of stale issues
 *   - built-in TypeScript types (no `@types/...` runtime risk)
 *   - 8 KB, smaller attack surface than adm-zip's ~50 KB
 *   - API maps directly to what we need: `unzipSync(bytes) → { path: bytes }`
 *
 * Threat model — the input buffer is fully untrusted (it came from a user upload):
 *
 *   1. **Zip-slip path traversal.** Every entry path is normalized; any `..`,
 *      absolute prefix, drive letter, or backslash survives is rejected.
 *   2. **Zip bombs.** We cap total uncompressed bytes (`maxTotalBytes`)
 *      across all files and reject the whole archive once exceeded —
 *      partial skills are worse than refused ones.
 *   3. **Per-file bounds.** Empty zips, zips without `SKILL.md`, files past
 *      `maxFileBytes`, archives past `maxFiles` are rejected.
 *   4. **Directory entries** (path ending `/`) are dropped — directories are
 *      implicit in `relPath` and have no payload.
 *   5. **Common prefix normalization.** Zips often ship a single top-level
 *      directory (`my-skill/SKILL.md`). We detect and strip it so the caller
 *      can write to its own naming convention without double-nesting.
 *   6. **Binary content** is rejected via a NUL-byte heuristic — skills are
 *      Markdown / code / JSON / YAML, not binaries.
 *
 * Failure surface: `UnzipError` with a stable `code` field so callers can
 * surface a domain-specific message to the user.
 */

import { unzipSync } from "fflate";

import type { SkillFile } from "@aibuddy/common";

export interface UnzipOptions {
  /** Max bytes for any single uncompressed file. Default 256 KiB. */
  maxFileBytes?: number;
  /** Max total uncompressed bytes across the whole archive. Default 2 MiB. */
  maxTotalBytes?: number;
  /** Max number of files (after filtering). Default 64. */
  maxFiles?: number;
}

const DEFAULTS = {
  maxFileBytes: 256 * 1024,
  maxTotalBytes: 2 * 1024 * 1024,
  maxFiles: 64,
};

export type UnzipErrorCode =
  | "invalid_zip"
  | "empty_zip"
  | "no_skill_md"
  | "path_traversal"
  | "absolute_path"
  | "file_too_large"
  | "archive_too_large"
  | "too_many_files"
  | "binary_content";

export class UnzipError extends Error {
  readonly code: UnzipErrorCode;
  constructor(code: UnzipErrorCode, message: string) {
    super(message);
    this.code = code;
    this.name = "UnzipError";
  }
}

/**
 * Normalize a zip entry name to a forward-slash relative path, or null if
 * it contains a traversal / absolute / backslash segment that can't be
 * trusted. Rejection runs BEFORE the longest-common-prefix strip because
 * the prefix itself could be malicious (e.g. `../../etc/`).
 */
function normalizeEntryName(name: string): string | null {
  // Reject backslash entries from Windows-produced zips that didn't
  // canonicalize. The zip spec is forward-slash; backslash is suspect.
  if (name.includes("\\")) return null;

  // Absolute paths and drive prefixes are never legal inside a skill zip.
  if (name.startsWith("/") || /^[a-zA-Z]:/.test(name)) return null;

  // Strip any `./` segments and collapse `/+` runs.
  const cleaned = name.replace(/\/+/g, "/").replace(/(^|\/)\.\//g, "$1");

  // Final check: no `..` segments at all (after the cleanup above, any
  // surviving `..` is a real traversal attempt).
  if (cleaned.split("/").includes("..")) return null;

  return cleaned;
}

/** Detect a single top-level directory prefix shared by every entry. */
function commonPrefix(names: string[]): string {
  if (names.length === 0) return "";
  const first = names[0];
  const slashIdx = first.indexOf("/");
  if (slashIdx < 0) return "";
  const prefix = first.slice(0, slashIdx + 1);
  for (const n of names) {
    if (!n.startsWith(prefix)) return "";
  }
  return prefix;
}

/**
 * Heuristic: detect if content looks like binary garbage. Skills are text
 * (Markdown, JSON, YAML, code), so a high NUL-byte ratio is a strong signal
 * someone uploaded the wrong file. False positives are rare; false negatives
 * are acceptable (storage will store whatever it's given).
 */
function looksBinary(bytes: Uint8Array): boolean {
  const sampleSize = Math.min(bytes.length, 512);
  let nulls = 0;
  for (let i = 0; i < sampleSize; i += 1) {
    if (bytes[i] === 0) nulls += 1;
  }
  // > 1% NUL bytes in the leading 512 bytes is binary-like for text payloads.
  return nulls > sampleSize * 0.01;
}

/**
 * Unzip a skill bundle and return its flat file list. Caller (skill-service)
 * passes the result to `skillRegistry.writeSkill` which re-validates the
 * SKILL.md frontmatter before persisting.
 *
 * Returns prefix-stripped relative paths. The skill name is determined by
 * SKILL.md frontmatter (validated downstream); this function does not name
 * the skill.
 */
export function unzipToSkillFiles(buffer: Buffer, options: UnzipOptions = {}): SkillFile[] {
  const limits = { ...DEFAULTS, ...options };

  let archive: Record<string, Uint8Array>;
  try {
    // fflate accepts Uint8Array. A `Buffer` IS a Uint8Array subclass, but
    // we cast explicitly to keep the type signature clean.
    archive = unzipSync(new Uint8Array(buffer));
  } catch (err) {
    throw new UnzipError("invalid_zip", `Failed to read zip: ${err instanceof Error ? err.message : "unknown error"}`);
  }

  const allEntries = Object.entries(archive);
  if (allEntries.length === 0) throw new UnzipError("empty_zip", "Zip archive contains no entries");

  // Pass 1 — drop directory entries, normalize names, reject malformed paths.
  const candidates: { name: string; bytes: Uint8Array }[] = [];
  for (const [rawName, bytes] of allEntries) {
    // Directory entries surface with a trailing slash; they carry no payload.
    if (rawName.endsWith("/")) continue;

    const normalized = normalizeEntryName(rawName);
    if (normalized === null) {
      throw new UnzipError(
        rawName.startsWith("/") ? "absolute_path" : "path_traversal",
        `Rejected entry path "${rawName}" — must be relative, no '..', no backslashes`,
      );
    }
    candidates.push({ name: normalized, bytes });
  }

  if (candidates.length === 0) throw new UnzipError("empty_zip", "Zip contained no file entries");
  if (candidates.length > limits.maxFiles) {
    throw new UnzipError("too_many_files", `Zip contains ${candidates.length} files (max ${limits.maxFiles})`);
  }

  // Pass 2 — strip optional single common top-level directory.
  const allNames = candidates.map((c) => c.name);
  const prefix = commonPrefix(allNames);
  const strippedNames = allNames.map((n) => n.slice(prefix.length));

  if (!strippedNames.includes("SKILL.md")) {
    throw new UnzipError(
      "no_skill_md",
      "Archive must contain a SKILL.md at the skill root (top-level or inside a single top-level directory)",
    );
  }

  // Pass 3 — enforce size budgets + decode as UTF-8 text.
  let totalBytes = 0;
  const files: SkillFile[] = [];
  const decoder = new TextDecoder("utf-8", { fatal: false });
  for (let i = 0; i < candidates.length; i += 1) {
    const { bytes } = candidates[i];
    const relPath = strippedNames[i];

    if (bytes.length > limits.maxFileBytes) {
      throw new UnzipError("file_too_large", `File "${relPath}" is ${bytes.length} bytes (max ${limits.maxFileBytes})`);
    }
    totalBytes += bytes.length;
    if (totalBytes > limits.maxTotalBytes) {
      throw new UnzipError(
        "archive_too_large",
        `Uncompressed size exceeds ${limits.maxTotalBytes} bytes after reading "${relPath}"`,
      );
    }
    if (looksBinary(bytes)) {
      throw new UnzipError(
        "binary_content",
        `File "${relPath}" appears to be binary — skill files must be text (Markdown / code / JSON / YAML)`,
      );
    }
    files.push({ relPath, content: decoder.decode(bytes) });
  }

  return files;
}
