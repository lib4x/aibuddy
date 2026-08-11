/**
 * FsSkillStorage — `SkillStorage` over the local filesystem.
 *
 * Default implementation shared by:
 *   - Desktop main process (single-user, paths derived from app userData)
 *   - Server local development (no R2 configured, points to monorepo `/skills/`)
 *
 * The implementation is intentionally simple — `fs/promises` only, no fancy
 * watch / atomic-rename logic. Atomic-per-skill is approximated by writing
 * `SKILL.md` LAST so a partial write leaves no parsable skill behind.
 *
 * Path safety: every relative path is resolved against the skill root and
 * rejected if it escapes via `..`, absolute prefix, or symlink (Windows-aware
 * via `sandbox-utils.isUnderRoot`).
 */

import fsp from "node:fs/promises";
import nodePath from "node:path";

import type { SkillScope, SkillTreeNode } from "@aibuddy/common";

import { isUnderRoot } from "./sandbox/sandbox-utils";
import type { SkillRawEntry, SkillStorage } from "./skill-storage";

const isWin = process.platform === "win32";
const SEP = nodePath.sep;

export interface FsSkillStorageOptions {
  /** Directory holding `system` scope skills. Required. */
  systemDir: string;
  /**
   * Directory containing user-scoped skills. The userId from a `SkillScope`
   * is appended as a subdirectory: `{userBaseDir}/{userId}/{skill}/SKILL.md`.
   * On desktop pass a single-user path (`{userData}/user-skills`) and either
   * use `{ kind: "user", userId: "local" }` consistently or set
   * `flatUserDir: true` to skip the userId segment.
   */
  userBaseDir: string;
  /**
   * When true, treat `userBaseDir` as the skills directly (no `{userId}`
   * subfolder). Used by desktop where the FS already represents one user.
   */
  flatUserDir?: boolean;
}

export function createFsSkillStorage(options: FsSkillStorageOptions): SkillStorage {
  const { systemDir, userBaseDir, flatUserDir = false } = options;

  function rootFor(scope: SkillScope): string {
    if (scope.kind === "system") return systemDir;
    return flatUserDir ? userBaseDir : nodePath.join(userBaseDir, scope.userId);
  }

  function skillDir(scope: SkillScope, name: string): string {
    return nodePath.join(rootFor(scope), name);
  }

  /** Resolve a relative path against a skill root and reject traversals. */
  function resolveSafely(root: string, relPath: string): string | null {
    const normalized = nodePath.normalize(relPath).replace(/\\/g, "/");
    if (normalized.includes("..") || nodePath.isAbsolute(normalized)) return null;
    const full = nodePath.normalize(nodePath.join(root, normalized));
    if (!isUnderRoot(full, root, SEP, isWin)) return null;
    return full;
  }

  async function readTreeRecursive(dir: string, relativePath = ""): Promise<SkillTreeNode[]> {
    try {
      const entries = await fsp.readdir(dir, { withFileTypes: true });
      const nodes: SkillTreeNode[] = [];

      for (const entry of entries.sort((a, b) => {
        // SKILL.md sorts first; directories before files; alphabetical otherwise.
        if (a.name === "SKILL.md") return -1;
        if (b.name === "SKILL.md") return 1;
        if (a.isDirectory() !== b.isDirectory()) return a.isDirectory() ? -1 : 1;
        return a.name.localeCompare(b.name);
      })) {
        const entryPath = relativePath ? `${relativePath}/${entry.name}` : entry.name;
        if (entry.isDirectory()) {
          const children = await readTreeRecursive(nodePath.join(dir, entry.name), entryPath);
          nodes.push({ name: entry.name, type: "directory", path: entryPath, children });
        } else {
          nodes.push({ name: entry.name, type: "file", path: entryPath });
        }
      }
      return nodes;
    } catch {
      return [];
    }
  }

  /** Recursively remove a directory tree — node 20 has fs.rm with recursive. */
  async function removeTree(dir: string): Promise<void> {
    await fsp.rm(dir, { recursive: true, force: true });
  }

  return {
    async listSkills(scope) {
      const root = rootFor(scope);
      let entries: import("node:fs").Dirent[];
      try {
        entries = await fsp.readdir(root, { withFileTypes: true });
      } catch {
        return [];
      }

      const dirs = entries.filter((e) => e.isDirectory());
      const results = await Promise.all(
        dirs.map(async (d): Promise<SkillRawEntry | null> => {
          try {
            const raw = await fsp.readFile(nodePath.join(root, d.name, "SKILL.md"), "utf8");
            return { name: d.name, rawSkillMd: raw };
          } catch {
            return null;
          }
        }),
      );
      return results.filter((r): r is SkillRawEntry => r !== null);
    },

    async readFile(scope, name, relPath) {
      const safe = resolveSafely(skillDir(scope, name), relPath);
      if (!safe) return null;
      try {
        return await fsp.readFile(safe, "utf8");
      } catch {
        return null;
      }
    },

    async readTree(scope, name) {
      return readTreeRecursive(skillDir(scope, name));
    },

    async skillExists(scope, name) {
      try {
        const stat = await fsp.stat(skillDir(scope, name));
        return stat.isDirectory();
      } catch {
        return false;
      }
    },

    async writeSkill(scope, name, files) {
      const root = skillDir(scope, name);

      // Wipe any previous version first — best-effort atomic-per-skill: while
      // we write, the directory is in a transient state, but `listSkills`
      // filters on a successful SKILL.md read, so a partial state surfaces
      // as "absent" rather than "corrupted".
      await removeTree(root);
      await fsp.mkdir(root, { recursive: true });

      // Write non-SKILL.md files first so consumers can't observe a parsable
      // skill until references / scripts are in place.
      const ordered = [...files].sort((a, b) => {
        if (a.relPath === "SKILL.md") return 1;
        if (b.relPath === "SKILL.md") return -1;
        return 0;
      });

      for (const file of ordered) {
        const safe = resolveSafely(root, file.relPath);
        if (!safe) throw new Error(`Rejected skill file path "${file.relPath}"`);
        await fsp.mkdir(nodePath.dirname(safe), { recursive: true });
        await fsp.writeFile(safe, file.content, "utf8");
      }
    },

    async deleteSkill(scope, name) {
      await removeTree(skillDir(scope, name));
    },
  };
}
