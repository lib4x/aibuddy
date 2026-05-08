/**
 * SkillRegistry — data layer for progressive skill loading.
 *
 * Follows agentskills.io specification: https://agentskills.io/specification
 *
 * Each skill lives in {skillsDir}/{name}/SKILL.md with:
 *   - frontmatter (YAML between --- delimiters): metadata (name, description, etc.)
 *   - body (Markdown after frontmatter): full skill instructions
 *
 * Two-phase loading:
 *   Phase 1 (init): scan skillsDir via Node FS, parse frontmatter → metadata cache
 *   Phase 2 (runtime): agent calls view_skill → load full content via sandbox on demand
 *
 * Supports multiple directories (system skills, user skills) with per-directory caching.
 *
 * This file is the data layer only — gating / trust / activation / audit live in
 * sibling modules (policy.ts / activation.ts / audit.ts) and orchestrate via this
 * module's outputs. Constraints documented in types.ts.
 */

import fsp from "node:fs/promises";
import nodePath from "node:path";
import matter from "gray-matter";

import type { ModelTier, SkillSource, SkillTreeNode } from "@zapvol/common";

import type { ISandbox } from "../../infra/sandbox";
import { isUnderRoot } from "../../infra/sandbox/sandbox-utils";
import type { Logger } from "../../logger";

const isWin = process.platform === "win32";

// ============================================================================
// Types
// ============================================================================

export interface SkillMetadata {
  name: string;
  description: string;
  descriptionZh?: string;
  compatibility?: string;
  allowedTools?: string[];
  metadata?: Record<string, string>;
  minTier?: ModelTier;
  dependencies?: { python?: string[]; node?: string[] };
  /**
   * Origin of the skill — set when the directory is registered. Defaults to
   * "system" when unspecified (current sandbox-mounted dir is system-only).
   * Trust is derived from this via policy.resolveTrustLevel().
   */
  source?: SkillSource;
}

// ============================================================================
// Parsers
// ============================================================================

const SKILL_NAME_RE = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?$/;

function isValidSkillName(name: string): boolean {
  if (!name || name.length > 64) return false;
  if (name.includes("--")) return false;
  return SKILL_NAME_RE.test(name);
}

const PACKAGE_SPEC_RE = /^[@a-zA-Z0-9_.\->=<~!]+$/;

function parsePackageList(raw: unknown): string[] | undefined {
  if (!raw) return undefined;
  const arr = Array.isArray(raw) ? raw.map(String) : typeof raw === "string" ? raw.split(/\s+/).filter(Boolean) : [];
  const safe = arr.filter((p) => PACKAGE_SPEC_RE.test(p));
  return safe.length > 0 ? safe : undefined;
}

function extractStringMetadata(raw: Record<string, unknown> | undefined): Record<string, string> | undefined {
  if (!raw || Object.keys(raw).length === 0) return undefined;
  const result: Record<string, string> = {};
  for (const [k, v] of Object.entries(raw)) {
    if (k === "zapvol") continue;
    if (typeof v === "string") result[k] = v;
  }
  return Object.keys(result).length > 0 ? result : undefined;
}

function parseDependencies(
  raw: Record<string, unknown> | undefined,
): { python?: string[]; node?: string[] } | undefined {
  if (!raw || Object.keys(raw).length === 0) return undefined;
  const python = parsePackageList(raw.python);
  const node = parsePackageList(raw.node);
  if (!python?.length && !node?.length) return undefined;
  return { ...(python?.length && { python }), ...(node?.length && { node }) };
}

type ParseSkillResult = { meta: SkillMetadata } | { reason: string };

function parseSkillFromRaw(dirName: string, raw: string, source: SkillSource): ParseSkillResult {
  let parsed: ReturnType<typeof matter>;
  try {
    parsed = matter(raw);
  } catch (err) {
    return { reason: `frontmatter parse failed: ${err instanceof Error ? err.message : "unknown error"}` };
  }
  const { data } = parsed;

  if (!data.name) return { reason: "missing 'name' in frontmatter" };
  if (!data.description) return { reason: "missing 'description' in frontmatter" };
  if (!isValidSkillName(String(data.name))) {
    return { reason: `invalid name "${data.name}" (require kebab-case, length <= 64, no '--')` };
  }
  if (data.name !== dirName) {
    return { reason: `frontmatter name "${data.name}" does not match directory "${dirName}"` };
  }
  if (String(data.description).length > 1024) {
    return { reason: `description length ${String(data.description).length} exceeds 1024 chars` };
  }

  const allowedTools =
    typeof data["allowed-tools"] === "string" ? data["allowed-tools"].split(/\s+/).filter(Boolean) : undefined;
  const rawMetadata =
    data.metadata && typeof data.metadata === "object" ? (data.metadata as Record<string, unknown>) : undefined;
  const zapvolMeta =
    rawMetadata?.zapvol && typeof rawMetadata.zapvol === "object"
      ? (rawMetadata.zapvol as Record<string, unknown>)
      : undefined;
  const rawDeps =
    zapvolMeta?.dependencies && typeof zapvolMeta.dependencies === "object"
      ? (zapvolMeta.dependencies as Record<string, unknown>)
      : undefined;
  const dependencies = parseDependencies(rawDeps);
  const metadata = extractStringMetadata(rawMetadata);

  const minTier: ModelTier | undefined =
    data.min_tier === "ultra" ? "ultra" : data.min_tier === "lite" ? "lite" : undefined;

  return {
    meta: {
      name: data.name,
      description: data.description,
      descriptionZh: data.description_zh || undefined,
      compatibility: data.compatibility || undefined,
      allowedTools,
      metadata,
      minTier,
      dependencies,
      source,
    },
  };
}

// ============================================================================
// Path Utils (for runtime sandbox access)
// ============================================================================

function sanitizeRelativePath(relativePath: string): string {
  const normalized = nodePath.normalize(relativePath).replace(/\\/g, "/");
  if (normalized.includes("..") || nodePath.isAbsolute(normalized)) {
    throw new Error(`Invalid path: "${relativePath}" must stay within skill directory`);
  }
  return normalized;
}

/**
 * Strip YAML frontmatter without reparsing the YAML — frontmatter is already
 * cached at scan time, and the body is the only output we need at load time.
 */
function stripFrontmatter(raw: string): string {
  const start = raw.startsWith("---\r\n") ? 5 : raw.startsWith("---\n") ? 4 : -1;
  if (start === -1) return raw.trim();
  const close = raw.indexOf("\n---", start);
  if (close === -1) return raw.trim();
  const after = raw.indexOf("\n", close + 4);
  return (after === -1 ? "" : raw.slice(after + 1)).trim();
}

function toSandboxSkillPath(sandbox: ISandbox, skillName: string, sanitizedPath: string): string {
  const parts = [sandbox.skillsDir!, skillName, sanitizedPath];
  if (sandbox.type === "e2b" || sandbox.type === "daytona") {
    return nodePath.posix.join(...parts.map((p) => p.replace(/\\/g, "/")));
  }
  return nodePath.join(...parts);
}

// ============================================================================
// SkillRegistry
// ============================================================================

function createSkillRegistry() {
  /** Per-directory cache: skillsDir → Map<skillName, SkillMetadata> */
  const dirCache = new Map<string, Map<string, SkillMetadata>>();
  /** Per-directory source annotation, captured when the dir is first scanned. */
  const dirSource = new Map<string, SkillSource>();
  let log: Logger | undefined;

  function getLog(): Logger {
    if (!log) throw new Error("SkillRegistry: logger not injected. Call setLogger() before using the registry.");
    return log;
  }

  function setLogger(parent: Logger) {
    log = parent.child({ module: "skill-registry" });
  }

  /** Scan a directory and cache its skills. Returns the cached map. */
  async function scanAndCache(skillsDir: string, source: SkillSource = "system"): Promise<Map<string, SkillMetadata>> {
    const skillMap = new Map<string, SkillMetadata>();

    try {
      const entries = await fsp.readdir(skillsDir, { withFileTypes: true });
      const dirs = entries.filter((e) => e.isDirectory());

      await Promise.all(
        dirs.map(async (d) => {
          let raw: string;
          try {
            raw = await fsp.readFile(nodePath.join(skillsDir, d.name, "SKILL.md"), "utf8");
          } catch (err) {
            // ENOENT is the expected case — directory has no SKILL.md, not a skill.
            // Anything else (permissions, IO) is worth surfacing.
            const code = (err as NodeJS.ErrnoException).code;
            if (code !== "ENOENT") {
              getLog().warn("skill.read_failed", {
                dir: d.name,
                error: err instanceof Error ? err.message : err,
              });
            }
            return;
          }
          const result = parseSkillFromRaw(d.name, raw, source);
          if ("reason" in result) {
            getLog().warn("skill.parse_rejected", { dir: d.name, reason: result.reason });
            return;
          }
          skillMap.set(result.meta.name, result.meta);
        }),
      );

      getLog().info("skill.scan_complete", { skillsDir, count: skillMap.size, source });
    } catch (error) {
      getLog().warn("skill.scan_failed", { skillsDir, error });
    }

    dirCache.set(skillsDir, skillMap);
    dirSource.set(skillsDir, source);
    return skillMap;
  }

  /** Recursively read directory tree for UI display. */
  async function readTreeRecursive(dir: string, relativePath: string = ""): Promise<SkillTreeNode[]> {
    try {
      const entries = await fsp.readdir(dir, { withFileTypes: true });
      const nodes: SkillTreeNode[] = [];

      for (const entry of entries.sort((a, b) => {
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

  /** Get or create the skill map for a directory */
  async function getSkillMap(skillsDir: string, source?: SkillSource): Promise<Map<string, SkillMetadata>> {
    const cached = dirCache.get(skillsDir);
    if (cached) return cached;
    return scanAndCache(skillsDir, source);
  }

  function getSkill(name: string, skillsDir: string): SkillMetadata | undefined {
    return dirCache.get(skillsDir)?.get(name);
  }

  function findSkill(name: string): SkillMetadata | undefined {
    for (const map of dirCache.values()) {
      const meta = map.get(name);
      if (meta) return meta;
    }
    return undefined;
  }

  async function getSummaries(skillsDir?: string, source?: SkillSource): Promise<SkillMetadata[]> {
    if (!skillsDir) return [];
    const map = await getSkillMap(skillsDir, source);
    return [...map.values()];
  }

  return {
    setLogger,

    /** Returns the registry's child logger — used by sibling modules (audit). */
    getLogger(): Logger {
      return getLog();
    },

    /** Initialize a skills directory (pre-warm cache). */
    async init(skillsDir?: string, source?: SkillSource): Promise<void> {
      if (!skillsDir) return;
      await getSkillMap(skillsDir, source);
    },

    /** Get skill metadata by name from a specific directory. */
    getSkill,

    /** Find skill metadata by name across all cached directories. */
    findSkill,

    /** Get all skill summaries from a directory (scans on first access). */
    getSummaries,

    /** Get all skill names from a directory. */
    async getNames(skillsDir?: string, source?: SkillSource): Promise<string[]> {
      if (!skillsDir) return [];
      const map = await getSkillMap(skillsDir, source);
      return [...map.keys()];
    },

    /** Get the source recorded for a skills directory (defaults to "system"). */
    getSourceFor(skillsDir: string): SkillSource {
      return dirSource.get(skillsDir) ?? "system";
    },

    /** Install skill dependencies via sandbox shell. */
    async ensureDependenciesInstalled(skillName: string, sandbox: ISandbox): Promise<void> {
      const meta = sandbox.skillsDir ? getSkill(skillName, sandbox.skillsDir) : findSkill(skillName);
      if (!meta?.dependencies || !sandbox.capabilities.shell) return;

      const { python, node } = meta.dependencies;
      const tasks: Promise<void>[] = [];

      if (python?.length) {
        const packages = python.join(" ");
        tasks.push(
          sandbox
            .execute({ command: `pip install ${packages}`, timeout: 120_000 })
            .then(() => getLog().info("skill.deps_installed", { skillName, type: "python", packages: python }))
            .catch((error) =>
              getLog().warn("skill.deps_install_failed", { skillName, type: "python", packages: python, error }),
            ),
        );
      }
      if (node?.length) {
        const packages = node.join(" ");
        tasks.push(
          sandbox
            .execute({ command: `npm install -g ${packages}`, timeout: 120_000 })
            .then(() => getLog().info("skill.deps_installed", { skillName, type: "node", packages: node }))
            .catch((error) =>
              getLog().warn("skill.deps_install_failed", { skillName, type: "node", packages: node, error }),
            ),
        );
      }

      await Promise.all(tasks);
    },

    /** Load a file from a skill directory via sandbox. */
    async loadFile(
      skillName: string,
      relativePath: string,
      sandbox: ISandbox,
    ): Promise<{ content: string; path: string } | null> {
      if (!sandbox.skillsDir) return null;
      const meta = getSkill(skillName, sandbox.skillsDir);
      if (!meta) return null;

      const sanitized = sanitizeRelativePath(relativePath);

      try {
        const fullPath = toSandboxSkillPath(sandbox, skillName, sanitized);
        const file = await sandbox.readFile({ path: fullPath });
        const content = sanitized === "SKILL.md" ? stripFrontmatter(file.content) : file.content;
        return { content, path: sanitized };
      } catch {
        return null;
      }
    },

    /** Format skill summaries for system prompt injection. */
    async formatForPrompt(skillsDir?: string): Promise<string> {
      const summaries = await getSummaries(skillsDir);
      if (summaries.length === 0) return "";

      const lines = summaries.map((s) => `- **${s.name}**: ${s.description}`);
      return lines.join("\n");
    },

    // ========================================================================
    // Filesystem operations (shared by server + desktop skill management)
    // ========================================================================

    /** Check if a skill directory exists. */
    async skillExists(skillsDir: string, name: string): Promise<boolean> {
      try {
        const stat = await fsp.stat(nodePath.join(skillsDir, name));
        return stat.isDirectory();
      } catch {
        return false;
      }
    },

    /** Read directory tree for a skill (UI detail view). */
    async readTree(skillsDir: string, name: string): Promise<SkillTreeNode[]> {
      const skillDir = nodePath.join(skillsDir, name);
      return readTreeRecursive(skillDir);
    },

    /** Read SKILL.md body content (without frontmatter). */
    async readSkillContent(skillsDir: string, name: string): Promise<string | null> {
      try {
        const raw = await fsp.readFile(nodePath.join(skillsDir, name, "SKILL.md"), "utf8");
        return stripFrontmatter(raw);
      } catch {
        return null;
      }
    },

    /** Read an arbitrary file within a skill directory. Path-traversal safe. */
    async readSkillFile(skillsDir: string, name: string, filePath: string): Promise<string | null> {
      const skillDir = nodePath.normalize(nodePath.join(skillsDir, name));
      const normalized = nodePath.normalize(nodePath.join(skillDir, filePath));

      if (!isUnderRoot(normalized, skillDir, nodePath.sep, isWin)) return null;

      try {
        return await fsp.readFile(normalized, "utf8");
      } catch {
        return null;
      }
    },
  };
}

export const skillRegistry = createSkillRegistry();
export type SkillRegistry = ReturnType<typeof createSkillRegistry>;
