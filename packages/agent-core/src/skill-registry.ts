/**
 * SkillRegistry — progressive skill loading for agent integration.
 *
 * Follows agentskills.io specification: https://agentskills.io/specification
 *
 * Each skill lives in skills/<name>/SKILL.md with:
 *   - frontmatter (YAML between --- delimiters): metadata (name, description, etc.)
 *   - body (markdown after frontmatter): full skill instructions
 *
 * Two-phase loading:
 *   Phase 1 (startup): scan SKILL.md files, parse frontmatter only → metadata
 *   Phase 2 (runtime): agent calls read_skill → load full content on demand
 *
 * All file access goes through sandbox (ISandbox).
 */

import path from "path";
import matter from "gray-matter";

import { isTierAccessible, type ModelTier } from "@zapvol/common";
import type { ISandbox } from "@zapvol/sandbox";

import { noopLogger, type Logger } from "./logger";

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
}

export interface SkillFull extends SkillMetadata {
  content: string;
}

// ============================================================================
// Parsers
// ============================================================================

const VALID_NAME_RE = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?$/;

function isValidSkillName(name: string): boolean {
  if (!name || name.length > 64) return false;
  if (name.includes("--")) return false;
  return VALID_NAME_RE.test(name);
}

const SAFE_PKG_RE = /^[@a-zA-Z0-9_.\->=<~!]+$/;

function parsePackageList(raw: unknown): string[] | undefined {
  if (!raw) return undefined;
  const arr = Array.isArray(raw) ? raw.map(String) : typeof raw === "string" ? raw.split(/\s+/).filter(Boolean) : [];
  const safe = arr.filter((p) => SAFE_PKG_RE.test(p));
  return safe.length > 0 ? safe : undefined;
}

function extractStringMetadata(raw: Record<string, unknown> | undefined): Record<string, string> | undefined {
  if (!raw || Object.keys(raw).length === 0) return undefined;
  const result: Record<string, string> = {};
  for (const [k, v] of Object.entries(raw)) {
    if (k === "zapvol" || k === "myna") continue;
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

// ============================================================================
// Path Utils
// ============================================================================

function sanitizeRelativePath(relativePath: string): string {
  const normalized = path.normalize(relativePath).replace(/\\/g, "/");
  if (normalized.includes("..") || path.isAbsolute(normalized)) {
    throw new Error(`Invalid path: "${relativePath}" must stay within skill directory`);
  }
  return normalized;
}

function toSandboxSkillPath(sandbox: ISandbox, skillName: string, sanitizedPath: string): string {
  const parts = [sandbox.skillsDir!, skillName, sanitizedPath];
  if (sandbox.type === "e2b" || sandbox.type === "daytona") {
    return path.posix.join(...parts.map((p) => p.replace(/\\/g, "/")));
  }
  return path.join(...parts);
}

// ============================================================================
// SkillRegistry
// ============================================================================

function createSkillRegistry() {
  const skillMap = new Map<string, SkillMetadata>();
  let loaded = false;
  let initializedSkillsDir: string | null = null;
  let logger: Logger = noopLogger;

  function setLogger(parent: Logger) {
    logger = parent.child({ module: "skill-registry" });
  }

  function registerSkill(dirName: string, raw: string): void {
    const { data } = matter(raw);

    if (!data.name || !data.description) return;
    if (!isValidSkillName(String(data.name))) return;
    if (data.name !== dirName) return;
    if (String(data.description).length > 1024) return;

    const allowedTools =
      typeof data["allowed-tools"] === "string" ? data["allowed-tools"].split(/\s+/).filter(Boolean) : undefined;
    const rawMetadata =
      data.metadata && typeof data.metadata === "object" ? (data.metadata as Record<string, unknown>) : undefined;
    const zapvolMeta =
      rawMetadata?.zapvol && typeof rawMetadata.zapvol === "object"
        ? (rawMetadata.zapvol as Record<string, unknown>)
        : rawMetadata?.myna && typeof rawMetadata.myna === "object"
          ? (rawMetadata.myna as Record<string, unknown>)
          : undefined;
    const rawDeps =
      zapvolMeta?.dependencies && typeof zapvolMeta.dependencies === "object"
        ? (zapvolMeta.dependencies as Record<string, unknown>)
        : undefined;
    const dependencies = parseDependencies(rawDeps);
    const metadata = extractStringMetadata(rawMetadata);

    const minTier: ModelTier | undefined =
      data.min_tier === "ultra" ? "ultra" : data.min_tier === "lite" ? "lite" : undefined;

    skillMap.set(data.name, {
      name: data.name,
      description: data.description,
      descriptionZh: data.description_zh || undefined,
      compatibility: data.compatibility || undefined,
      allowedTools,
      metadata,
      minTier,
      dependencies,
    });
  }

  async function scanSkills(sandbox: ISandbox): Promise<void> {
    skillMap.clear();
    const skillsDir = sandbox.skillsDir!;
    const result = await sandbox.ls({ path: skillsDir });
    const dirs = result.entries.filter((e) => e.type === "directory");

    await Promise.all(
      dirs.map(async (dir) => {
        const skillPath = toSandboxSkillPath(sandbox, dir.name, "SKILL.md");
        try {
          const file = await sandbox.readFile({ path: skillPath });
          registerSkill(dir.name, file.content);
        } catch (error) {
          logger.warn("skill.read_failed", { skillName: dir.name, path: skillPath, error });
        }
      }),
    );

    logger.info("skill.scan_complete", { skillsDir, count: skillMap.size });
    loaded = true;
  }

  async function init(sandbox?: ISandbox): Promise<void> {
    if (loaded && sandbox?.skillsDir === initializedSkillsDir) return;

    if (!sandbox?.skillsDir) {
      loaded = true;
      return;
    }

    try {
      await scanSkills(sandbox);
      initializedSkillsDir = sandbox.skillsDir;
    } catch (error) {
      logger.error("skill.init_failed", { skillsDir: sandbox.skillsDir, error });
      loaded = true;
    }
  }

  function filterSkills(tier?: ModelTier): SkillMetadata[] {
    const all = [...skillMap.values()];
    if (!tier) return all;
    return all.filter((m) => isTierAccessible(tier, m.minTier ?? "pro"));
  }

  return {
    setLogger,

    async getSummaries(tier?: ModelTier, sandbox?: ISandbox): Promise<SkillMetadata[]> {
      await init(sandbox);
      return filterSkills(tier);
    },

    async getNames(tier?: ModelTier, sandbox?: ISandbox): Promise<string[]> {
      await init(sandbox);
      return filterSkills(tier).map((m) => m.name);
    },

    async ensureDependenciesInstalled(skillName: string, sandbox?: ISandbox): Promise<void> {
      await init(sandbox);
      const meta = skillMap.get(skillName);
      if (!meta?.dependencies || !sandbox?.capabilities?.shell) return;

      const { python, node } = meta.dependencies;
      if (python?.length) {
        const packages = python.join(" ");
        try {
          await sandbox.execute({ command: `pip install ${packages}`, timeout: 120_000 });
          logger.info("skill.deps_installed", { skillName, type: "python", packages: python });
        } catch (error) {
          logger.warn("skill.deps_install_failed", { skillName, type: "python", packages: python, error });
        }
      }
      if (node?.length) {
        const packages = node.join(" ");
        try {
          await sandbox.execute({ command: `npm install -g ${packages}`, timeout: 120_000 });
          logger.info("skill.deps_installed", { skillName, type: "node", packages: node });
        } catch (error) {
          logger.warn("skill.deps_install_failed", { skillName, type: "node", packages: node, error });
        }
      }
    },

    async loadSkill(name: string, sandbox?: ISandbox): Promise<SkillFull | null> {
      const result = await this.loadFile(name, "SKILL.md", sandbox);
      if (!result) return null;

      const meta = skillMap.get(name);
      if (!meta) return null;

      return { ...meta, content: result.content };
    },

    async loadFile(
      skillName: string,
      relativePath: string,
      sandbox?: ISandbox,
    ): Promise<{ content: string; path: string } | null> {
      await init(sandbox);

      const meta = skillMap.get(skillName);
      if (!meta || !sandbox?.skillsDir) return null;

      const sanitized = sanitizeRelativePath(relativePath);

      try {
        const fullPath = toSandboxSkillPath(sandbox, skillName, sanitized);
        const file = await sandbox.readFile({ path: fullPath });
        if (sanitized === "SKILL.md") {
          const { content } = matter(file.content);
          return { content: content.trim(), path: sanitized };
        }
        return { content: file.content, path: sanitized };
      } catch {
        return null;
      }
    },

    async formatForPrompt(tier?: ModelTier, sandbox?: ISandbox): Promise<string> {
      const summaries = await this.getSummaries(tier, sandbox);
      if (summaries.length === 0) return "";

      const lines = summaries.map((s) => `- **${s.name}**: ${s.description}`);
      return lines.join("\n");
    },
  };
}

export const skillRegistry = createSkillRegistry();
