/**
 * SKILL.md parser + validator — pure functions, no IO, no state.
 *
 * Used by the registry at load time and by upload-time validators that need
 * the same rules without going through storage. Keep this file free of
 * storage / cache / logger dependencies so it stays trivially testable.
 */

import matter from "gray-matter";

import {
  SKILL_CATEGORIES,
  type SkillCategory,
  type SkillMetaPatch,
  type SkillPresentation,
  type SkillSource,
  type UserTier,
} from "@aibuddy/common";

// ============================================================================
// Types
// ============================================================================

export interface SkillMetadata extends SkillPresentation {
  name: string;
  description: string;
  descriptionZh?: string;
  compatibility?: string;
  allowedTools?: string[];
  metadata?: Record<string, string>;
  minTier?: UserTier;
  dependencies?: { python?: string[]; node?: string[] };
  /**
   * Origin of the skill — set when the skill is parsed from its scope. Trust
   * is derived from this via `policy.trustLevelFor()`.
   */
  source: SkillSource;
  /** Categories from frontmatter (`category:`), filtered to the known set. */
  category?: SkillCategory[];
  /** Cover image URL from frontmatter (`cover:`). Optional enhancement. */
  cover?: string;
  /** Example prompts from frontmatter (`example_prompts:`), trimmed + capped. */
  examplePrompts?: string[];
  examplePromptsZh?: string[];
  /**
   * Author-declared version tag from frontmatter (`version:` in SKILL.md).
   * Optional — opt-in. When present it is shown in the L1 listing and returned
   * by `view_skill`, so an author who bumps it on a meaningful edit lets a
   * running agent notice the change (listed version ≠ loaded version → reload).
   * The author owns bumping it; we do not derive it from content. Absent ⇒ no
   * tag shown and no mid-task self-heal for that skill. See `view-skill.tool.ts`.
   */
  version?: string;
}

export type ParseSkillResult = { meta: SkillMetadata } | { reason: string };

// ============================================================================
// Validators
// ============================================================================

const SKILL_NAME_RE = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?$/;

/** Read the optional author-declared `version` from frontmatter. Coerces
 *  YAML numbers (`version: 1.2` → "1.2"), trims, caps length so it stays a
 *  compact prompt tag, and normalizes empty/missing to undefined. */
function parseVersion(raw: unknown): string | undefined {
  if (raw === undefined || raw === null) return undefined;
  const v = String(raw).trim().slice(0, 32);
  return v || undefined;
}

export function isValidSkillName(name: string): boolean {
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
    if (k === "aibuddy") continue;
    if (typeof v === "string") result[k] = v;
  }
  return Object.keys(result).length > 0 ? result : undefined;
}

const CATEGORY_SET = new Set<string>(SKILL_CATEGORIES);

/** Read `category:` (YAML list or comma/space string) → known categories only,
 *  lower-cased, de-duped, order preserved. Unknown values are dropped. */
function parseCategories(raw: unknown): SkillCategory[] | undefined {
  const arr = Array.isArray(raw) ? raw.map(String) : typeof raw === "string" ? raw.split(/[,\s]+/) : [];
  const seen = new Set<SkillCategory>();
  for (const item of arr) {
    const c = item.trim().toLowerCase();
    if (CATEGORY_SET.has(c)) seen.add(c as SkillCategory);
  }
  return seen.size > 0 ? [...seen] : undefined;
}

/** Read `example_prompts:` → trimmed non-empty strings, capped at 6. */
function parseExamplePrompts(raw: unknown): string[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out = raw
    .map((p) => (typeof p === "string" ? p.trim() : ""))
    .filter(Boolean)
    .slice(0, 6);
  return out.length > 0 ? out : undefined;
}

/** Read `cover:` → trimmed URL string, or undefined. */
function parseCover(raw: unknown): string | undefined {
  if (typeof raw !== "string") return undefined;
  const v = raw.trim().slice(0, 2048);
  return v || undefined;
}

function parseDisplayText(raw: unknown, max: number): string | undefined {
  return typeof raw === "string" ? raw.trim().slice(0, max) || undefined : undefined;
}

function parseUpdatedAt(raw: unknown): string | undefined {
  const value = raw instanceof Date ? raw.getTime() : typeof raw === "string" ? Date.parse(raw) : NaN;
  return Number.isFinite(value) ? new Date(value).toISOString() : undefined;
}

function parseDependencies(
  raw: Record<string, unknown> | undefined,
): { python?: string[]; node?: string[] } | undefined {
  if (!raw || Object.keys(raw).length === 0) return undefined;
  const python = parsePackageList(raw.python);
  const node = parsePackageList(raw.node);
  if (!python && !node) return undefined;
  const out: { python?: string[]; node?: string[] } = {};
  if (python) out.python = python;
  if (node) out.node = node;
  return out;
}

// ============================================================================
// Parsers
// ============================================================================

/**
 * Parse SKILL.md frontmatter + validate. Pure function — exported because
 * upload-time validators want the same rules without going through storage.
 */
export function parseSkillFromRaw(dirName: string, raw: string, source: SkillSource): ParseSkillResult {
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
  const aibuddyMeta =
    rawMetadata?.aibuddy && typeof rawMetadata.aibuddy === "object"
      ? (rawMetadata.aibuddy as Record<string, unknown>)
      : undefined;
  const rawDeps =
    aibuddyMeta?.dependencies && typeof aibuddyMeta.dependencies === "object"
      ? (aibuddyMeta.dependencies as Record<string, unknown>)
      : undefined;
  const dependencies = parseDependencies(rawDeps);
  const metadata = extractStringMetadata(rawMetadata);

  const minTier: UserTier | undefined =
    data.min_tier === "ultra" ? "ultra" : data.min_tier === "lite" ? "lite" : undefined;

  return {
    meta: {
      name: data.name,
      description: data.description,
      descriptionZh: data.description_zh || undefined,
      displayName: parseDisplayText(data.display_name, 100),
      displayNameZh: parseDisplayText(data.display_name_zh, 100),
      summary: parseDisplayText(data.summary, 500),
      summaryZh: parseDisplayText(data.summary_zh, 500),
      publisher: parseDisplayText(data.publisher, 100),
      updatedAt: parseUpdatedAt(data.updated_at),
      compatibility: data.compatibility || undefined,
      allowedTools,
      metadata,
      minTier,
      dependencies,
      source,
      category: parseCategories(data.category),
      cover: parseCover(data.cover),
      examplePrompts: parseExamplePrompts(data.example_prompts),
      examplePromptsZh: parseExamplePrompts(data.example_prompts_zh),
      version: parseVersion(data.version),
    },
  };
}

/**
 * Strip YAML frontmatter without reparsing — we already parsed at scan time,
 * and the body is the only output we need at read time. Tolerant of `\r\n` and
 * `\n` line endings; falls through when no frontmatter is present.
 */
export function stripFrontmatter(raw: string): string {
  const start = raw.startsWith("---\r\n") ? 5 : raw.startsWith("---\n") ? 4 : -1;
  if (start === -1) return raw.trim();
  const close = raw.indexOf("\n---", start);
  if (close === -1) return raw.trim();
  const after = raw.indexOf("\n", close + 4);
  return (after === -1 ? "" : raw.slice(after + 1)).trim();
}

/** Editable-via-admin frontmatter fields. An empty array clears the field. */
export interface SkillFrontmatterPatch extends SkillMetaPatch {
  updatedAt?: string;
}

/**
 * Apply a metadata patch to a SKILL.md's frontmatter and re-serialize, leaving
 * the body + every other frontmatter key intact. Used by admin metadata editing.
 * gray-matter re-dumps the YAML, so frontmatter formatting (folding / key order)
 * may change — the values do not.
 */
export function updateSkillFrontmatter(raw: string, patch: SkillFrontmatterPatch): string {
  const parsed = matter(raw);
  const data: Record<string, unknown> = { ...parsed.data };

  const textFields = {
    displayName: "display_name",
    displayNameZh: "display_name_zh",
    summary: "summary",
    summaryZh: "summary_zh",
    publisher: "publisher",
    updatedAt: "updated_at",
  } as const;
  for (const key of Object.keys(textFields) as Array<keyof typeof textFields>) {
    const value = patch[key];
    if (value === undefined) continue;
    if (value.trim()) data[textFields[key]] = value.trim();
    else delete data[textFields[key]];
  }

  if (patch.category !== undefined) {
    if (patch.category.length > 0) data.category = patch.category;
    else delete data.category;
  }
  if (patch.examplePrompts !== undefined) {
    const cleaned = patch.examplePrompts.map((p) => p.trim()).filter(Boolean);
    if (cleaned.length > 0) data.example_prompts = cleaned;
    else delete data.example_prompts;
  }
  if (patch.examplePromptsZh !== undefined) {
    const cleaned = patch.examplePromptsZh.map((p) => p.trim()).filter(Boolean);
    if (cleaned.length) data.example_prompts_zh = cleaned;
    else delete data.example_prompts_zh;
  }

  return matter.stringify(parsed.content, data);
}
