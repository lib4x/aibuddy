/**
 * Skill IPC handlers — desktop (Electron main process).
 *
 * System skills: read from filesystem (skills/ directory)
 * User skill state: stored in local SQLite (enable/disable only)
 */

import { randomUUID } from "crypto";
import fsp from "fs/promises";
import path from "path";
import { and, eq } from "drizzle-orm";
import { app, ipcMain } from "electron";
import matter from "gray-matter";

import type { ModelTier, Skill, SkillDetail, SkillSource, SkillTreeNode } from "@zapvol/common";
import { isTierAccessible } from "@zapvol/common";

import type { DesktopDatabase } from "../db";
import { userSkill } from "../db/schema";

// ============================================================================
// Path config
// ============================================================================

function getSystemSkillsDir(): string {
  if (process.env.SKILLS_DIR) return process.env.SKILLS_DIR;
  // In dev: monorepo root skills/
  if (!app.isPackaged) return path.resolve(app.getAppPath(), "../../skills");
  // In prod: bundled with the app
  return path.join(process.resourcesPath, "skills");
}

function getUserSkillsDir(): string {
  return path.join(app.getPath("userData"), "user-skills");
}

// ============================================================================
// Filesystem utilities
// ============================================================================

const VALID_NAME_RE = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?$/;

interface SkillMeta {
  name: string;
  description: string;
  descriptionZh?: string;
  compatibility?: string;
  minTier?: ModelTier;
}

function parseSkillMetadata(dirName: string, raw: string): SkillMeta | null {
  try {
    const { data } = matter(raw);
    if (!data.name || !data.description) return null;
    if (!VALID_NAME_RE.test(String(data.name)) || String(data.name).length > 64) return null;
    if (data.name !== dirName) return null;

    const minTier: ModelTier | undefined =
      data.min_tier === "ultra" ? "ultra" : data.min_tier === "lite" ? "lite" : undefined;

    return {
      name: data.name,
      description: data.description,
      descriptionZh: data.description_zh || undefined,
      compatibility: data.compatibility || undefined,
      minTier,
    };
  } catch {
    return null;
  }
}

async function scanSkillsDir(dir: string): Promise<SkillMeta[]> {
  try {
    const entries = await fsp.readdir(dir, { withFileTypes: true });
    const dirs = entries.filter((e) => e.isDirectory());

    const results = await Promise.all(
      dirs.map(async (d) => {
        try {
          const raw = await fsp.readFile(path.join(dir, d.name, "SKILL.md"), "utf8");
          return parseSkillMetadata(d.name, raw);
        } catch {
          return null;
        }
      }),
    );

    return results.filter((m): m is SkillMeta => m !== null);
  } catch {
    return [];
  }
}

async function readTree(dir: string, relativePath: string = ""): Promise<SkillTreeNode[]> {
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
        const children = await readTree(path.join(dir, entry.name), entryPath);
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

// ============================================================================
// Cache
// ============================================================================

let systemSkillsCache: SkillMeta[] | null = null;

async function getSystemSkills(): Promise<SkillMeta[]> {
  if (systemSkillsCache) return systemSkillsCache;
  systemSkillsCache = await scanSkillsDir(getSystemSkillsDir());
  return systemSkillsCache;
}

// ============================================================================
// Mappers
// ============================================================================

function toSkill(meta: SkillMeta, source: SkillSource, enabled: boolean, userTier: ModelTier): Skill {
  const accessible = source === "user" ? true : isTierAccessible(userTier, meta.minTier ?? "pro");
  return {
    name: meta.name,
    description: meta.description,
    descriptionZh: meta.descriptionZh,
    source,
    enabled,
    accessible,
    ...(source !== "user" && { minTier: meta.minTier ?? "pro" }),
  };
}

// ============================================================================
// Handlers
// ============================================================================

export function registerSkillHandlers(db: DesktopDatabase) {
  // Desktop is single-user, tier defaults to "pro"
  const userTier: ModelTier = "pro";

  function getEnabledMap(): Map<string, boolean> {
    const rows = db.select().from(userSkill).all();
    const map = new Map<string, boolean>();
    for (const row of rows) {
      map.set(`${row.source}:${row.name}`, row.enabled === 1);
    }
    return map;
  }

  // skill:list → { system: Skill[], user: Skill[] }
  ipcMain.handle("skill:list", async () => {
    const [systemMetas, userMetas] = await Promise.all([getSystemSkills(), scanSkillsDir(getUserSkillsDir())]);

    const enabledMap = getEnabledMap();

    return {
      system: systemMetas.map((meta) =>
        toSkill(meta, "system", enabledMap.get(`system:${meta.name}`) ?? true, userTier),
      ),
      user: userMetas.map((meta) => toSkill(meta, "user", enabledMap.get(`user:${meta.name}`) ?? true, userTier)),
    };
  });

  // skill:detail → SkillDetail
  ipcMain.handle("skill:detail", async (_event, name: string, source: SkillSource = "system") => {
    const baseDir = source === "user" ? getUserSkillsDir() : getSystemSkillsDir();
    const skillDir = path.join(baseDir, name);

    const raw = await fsp.readFile(path.join(skillDir, "SKILL.md"), "utf8").catch(() => null);
    if (!raw) return null;

    const { data, content } = matter(raw);
    const meta = parseSkillMetadata(name, raw);
    if (!meta) return null;

    const tree = await readTree(skillDir);
    const enabledMap = getEnabledMap();
    const accessible = source === "user" ? true : isTierAccessible(userTier, meta.minTier ?? "pro");

    const detail: SkillDetail = {
      name: meta.name,
      description: meta.description,
      descriptionZh: meta.descriptionZh,
      source,
      enabled: enabledMap.get(`${source}:${name}`) ?? true,
      accessible,
      minTier: source !== "user" ? (meta.minTier ?? "pro") : undefined,
      content: content.trim(),
      tree,
      metadata:
        data.metadata && typeof data.metadata === "object" ? (data.metadata as Record<string, string>) : undefined,
      compatibility: meta.compatibility,
    };

    return detail;
  });

  // skill:file → { path, content }
  ipcMain.handle("skill:file", async (_event, name: string, source: SkillSource, filePath: string) => {
    const baseDir = source === "user" ? getUserSkillsDir() : getSystemSkillsDir();
    const fullPath = path.join(baseDir, name, filePath);

    // Path traversal prevention
    const normalized = path.normalize(fullPath);
    const skillDir = path.join(baseDir, name);
    if (!normalized.startsWith(skillDir)) {
      throw new Error("Invalid file path");
    }

    const content = await fsp.readFile(normalized, "utf8");
    return { path: filePath, content };
  });

  // skill:toggle → { name, enabled }
  ipcMain.handle("skill:toggle", async (_event, name: string, source: SkillSource, enabled: boolean) => {
    const now = Date.now();
    const existing = db
      .select()
      .from(userSkill)
      .where(and(eq(userSkill.name, name), eq(userSkill.source, source)))
      .get();

    if (existing) {
      db.update(userSkill)
        .set({ enabled: enabled ? 1 : 0, updatedAt: now })
        .where(eq(userSkill.id, existing.id))
        .run();
    } else {
      db.insert(userSkill)
        .values({ id: randomUUID(), name, source, enabled: enabled ? 1 : 0, createdAt: now, updatedAt: now })
        .run();
    }

    return { name, enabled };
  });

  // Legacy stubs for backward compatibility
  ipcMain.handle("skill:install", async (_event, name: string, source?: string) => {
    return { name, source: source ?? "user", enabled: true };
  });

  ipcMain.handle("skill:update", async (_event, name: string, data: { enabled?: boolean }) => {
    if (data.enabled !== undefined) {
      const now = Date.now();
      const existing = db
        .select()
        .from(userSkill)
        .where(and(eq(userSkill.name, name), eq(userSkill.source, "system")))
        .get();

      if (existing) {
        db.update(userSkill)
          .set({ enabled: data.enabled ? 1 : 0, updatedAt: now })
          .where(eq(userSkill.id, existing.id))
          .run();
      } else {
        db.insert(userSkill)
          .values({
            id: randomUUID(),
            name,
            source: "system",
            enabled: data.enabled ? 1 : 0,
            createdAt: now,
            updatedAt: now,
          })
          .run();
      }
    }
    return { name, enabled: data.enabled ?? true };
  });

  ipcMain.handle("skill:remove", async (_event, name: string) => {
    db.delete(userSkill).where(eq(userSkill.name, name)).run();
  });
}
