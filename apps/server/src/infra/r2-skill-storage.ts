/**
 * R2SkillStorage — `SkillStorage` over Cloudflare R2.
 *
 * Key layout (single bucket, prefix-namespaced):
 *
 *   skills/system/{name}/SKILL.md
 *   skills/system/{name}/references/*.md
 *   skills/users/{userId}/{name}/SKILL.md
 *   skills/users/{userId}/{name}/references/*.md
 *
 * Write atomicity (best-effort): the skill is fully deleted, then non-SKILL.md
 * files are written first, then SKILL.md last. `listSkills` filters on a
 * successful SKILL.md fetch, so a torn write surfaces as "absent" rather than
 * "corrupted". For stronger guarantees we'd need a versioned-prefix swap;
 * not worth the complexity for the v1 user-upload path.
 *
 * Path safety: relative paths are normalized + traversal-checked at this
 * boundary (interface contract). Empty / `.` segments and `..` are rejected.
 */

import nodePath from "node:path";

import type { SkillScope, SkillTreeNode } from "@aibuddy/common";
import type { SkillRawEntry, SkillStorage } from "@aibuddy/backend";

import { createLogger } from "@/lib/logger";
import type { R2Client } from "@/lib/r2";

const log = createLogger("r2-skill-storage");

const ROOT_PREFIX = "skills";

function prefixFor(scope: SkillScope): string {
  return scope.kind === "system" ? `${ROOT_PREFIX}/system/` : `${ROOT_PREFIX}/users/${scope.userId}/`;
}

function skillPrefix(scope: SkillScope, name: string): string {
  return `${prefixFor(scope)}${name}/`;
}

/**
 * Normalize a caller-supplied relative path to a slash-style key fragment.
 * Returns null when the path tries to escape the skill root or contains
 * disallowed segments.
 */
function safeRelPath(relPath: string): string | null {
  // Disallow backslashes wholesale — R2 keys are slash-only.
  if (relPath.includes("\\")) return null;
  // POSIX-normalize and verify no segment is `..`.
  const normalized = nodePath.posix.normalize(relPath);
  if (normalized.startsWith("/") || normalized.startsWith("..")) return null;
  if (normalized.split("/").includes("..")) return null;
  if (normalized === "." || normalized === "") return null;
  return normalized;
}

/** Build a SkillTreeNode forest from a flat list of `relPath` keys. */
function buildTree(relPaths: string[]): SkillTreeNode[] {
  type DirAcc = Map<string, DirAcc | true>;
  const root: DirAcc = new Map();

  for (const rel of relPaths) {
    const parts = rel.split("/");
    let cursor: DirAcc = root;
    for (let i = 0; i < parts.length; i += 1) {
      const name = parts[i];
      const isLast = i === parts.length - 1;
      if (isLast) {
        cursor.set(name, true);
      } else {
        let next = cursor.get(name);
        if (next === true || !next) {
          next = new Map();
          cursor.set(name, next);
        }
        cursor = next;
      }
    }
  }

  function emit(acc: DirAcc, parent: string): SkillTreeNode[] {
    const out: SkillTreeNode[] = [];
    const entries = [...acc.entries()].sort(([a, av], [b, bv]) => {
      // SKILL.md first, then directories, then files, alpha within group.
      if (a === "SKILL.md") return -1;
      if (b === "SKILL.md") return 1;
      const aDir = av !== true;
      const bDir = bv !== true;
      if (aDir !== bDir) return aDir ? -1 : 1;
      return a.localeCompare(b);
    });
    for (const [name, value] of entries) {
      const path = parent ? `${parent}/${name}` : name;
      if (value === true) {
        out.push({ name, type: "file", path });
      } else {
        out.push({ name, type: "directory", path, children: emit(value, path) });
      }
    }
    return out;
  }
  return emit(root, "");
}

export function createR2SkillStorage(r2: R2Client): SkillStorage {
  if (!r2.enabled) {
    throw new Error("createR2SkillStorage: R2 client is not enabled — check R2_* env vars");
  }

  /**
   * Concurrency cap for fan-out GETs / DELETEs. Conservative — most skill
   * scopes hold tens of files, not hundreds; raising this would only matter
   * for pathologically large user libraries.
   */
  const CONCURRENCY = 8;

  async function mapWithLimit<T, R>(items: readonly T[], fn: (item: T) => Promise<R>): Promise<R[]> {
    const results: R[] = new Array(items.length);
    let cursor = 0;
    async function worker() {
      while (true) {
        const idx = cursor;
        cursor += 1;
        if (idx >= items.length) return;
        results[idx] = await fn(items[idx]);
      }
    }
    const workers = Array.from({ length: Math.min(CONCURRENCY, items.length) }, () => worker());
    await Promise.all(workers);
    return results;
  }

  return {
    async listSkills(scope) {
      const prefix = prefixFor(scope);
      const objects = await r2.list(prefix);

      // Group by skill name (first path segment after the scope prefix).
      const names = new Set<string>();
      for (const obj of objects) {
        const rest = obj.key.slice(prefix.length);
        const slash = rest.indexOf("/");
        if (slash <= 0) continue;
        names.add(rest.slice(0, slash));
      }
      if (names.size === 0) return [];

      const nameList = [...names].sort();
      const entries = await mapWithLimit(nameList, async (name): Promise<SkillRawEntry | null> => {
        const key = `${prefix}${name}/SKILL.md`;
        const buf = await r2.get(key);
        if (!buf) return null;
        return { name, rawSkillMd: buf.toString("utf8") };
      });
      return entries.filter((e): e is SkillRawEntry => e !== null);
    },

    async readFile(scope, name, relPath) {
      const safe = safeRelPath(relPath);
      if (!safe) return null;
      const key = `${skillPrefix(scope, name)}${safe}`;
      const buf = await r2.get(key);
      return buf ? buf.toString("utf8") : null;
    },

    async readTree(scope, name) {
      const prefix = skillPrefix(scope, name);
      const objects = await r2.list(prefix);
      const relPaths = objects.map((o) => o.key.slice(prefix.length)).filter((p) => p.length > 0);
      return buildTree(relPaths);
    },

    async skillExists(scope, name) {
      const head = await r2.head(`${skillPrefix(scope, name)}SKILL.md`);
      return head !== null;
    },

    async writeSkill(scope, name, files) {
      // Wipe prior version first — same atomicity story as FsSkillStorage.
      await this.deleteSkill(scope, name);

      const prefix = skillPrefix(scope, name);
      // Non-SKILL.md files first, SKILL.md last so a partial write isn't
      // discoverable via listSkills (which keys on SKILL.md existence).
      const ordered = [...files].sort((a, b) => {
        if (a.relPath === "SKILL.md") return 1;
        if (b.relPath === "SKILL.md") return -1;
        return 0;
      });

      for (const file of ordered) {
        const safe = safeRelPath(file.relPath);
        if (!safe) throw new Error(`Rejected skill file path "${file.relPath}"`);
        const key = `${prefix}${safe}`;
        const body = Buffer.from(file.content, "utf8");
        await r2.upload(key, body, contentTypeFor(safe));
      }
      log.info("r2-skill.written", { scope, name, files: files.length });
    },

    async deleteSkill(scope, name) {
      const prefix = skillPrefix(scope, name);
      const objects = await r2.list(prefix);
      if (objects.length === 0) return;
      await mapWithLimit(objects, (obj) => r2.delete(obj.key));
      log.info("r2-skill.deleted", { scope, name, files: objects.length });
    },
  };
}

/** Content type by extension — keeps R2-served files servable if exposed publicly later. */
function contentTypeFor(relPath: string): string {
  const ext = relPath.includes(".") ? relPath.slice(relPath.lastIndexOf(".") + 1).toLowerCase() : "";
  switch (ext) {
    case "md":
      return "text/markdown; charset=utf-8";
    case "json":
      return "application/json; charset=utf-8";
    case "yaml":
    case "yml":
      return "application/x-yaml; charset=utf-8";
    case "txt":
      return "text/plain; charset=utf-8";
    default:
      return "text/plain; charset=utf-8";
  }
}
