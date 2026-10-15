/**
 * SkillRegistry — orchestration over storage + cache.
 *
 *   ┌──────────────────────────────────────────────────────────────┐
 *   │ SkillRegistry — parse, validate, cache fan-out, trust wrap   │
 *   └────────────────┬──────────────────────┬──────────────────────┘
 *                    │ injected             │ injected
 *           ┌───────▼─────────┐   ┌────────▼─────────┐
 *           │   SkillStorage   │   │  SkillMetaCache  │
 *           │ (R2 / FS)        │   │ (Redis / Map)    │
 *           └──────────────────┘   └──────────────────┘
 *
 * Holds no IO of its own — every byte goes through storage, every cache
 * lookup goes through cache. Same agent runtime works on server (R2 + Redis)
 * and desktop (FS + in-memory Map).
 *
 * Public API is scope-based: callers pass `SkillScope[]`. Parser + validator
 * helpers live in `./skill-parser`. Gating / trust / activation / audit are
 * sibling modules.
 *
 * Spec: https://agentskills.io/specification
 */

import type { SkillFile, SkillScope, SkillTreeNode } from "@aibuddy/common";
import { sourceOfScope } from "@aibuddy/common";
import type { Logger } from "@aibuddy/logger";
import { noopLogger } from "@aibuddy/logger";

import type { SkillMetaCache } from "./skill-meta-cache";
import { createInMemorySkillMetaCache } from "./skill-meta-cache";
import type { SkillMetadata } from "./skill-parser";
import { isValidSkillName, parseSkillFromRaw, stripFrontmatter, updateSkillFrontmatter } from "./skill-parser";
import type { SkillRawEntry, SkillStorage } from "./skill-storage";

// ============================================================================
// Types
// ============================================================================

/**
 * Resolver for the admin-controlled "globally disabled system skills" set.
 * Server injects a DB query; desktop / tests omit (no global filtering).
 */
export type SystemFlagsProvider = () => Promise<Set<string>>;

export interface SkillRegistryDeps {
  storage: SkillStorage;
  cache?: SkillMetaCache<SkillMetadata>;
  systemFlagsProvider?: SystemFlagsProvider;
  logger?: Logger;
}

/**
 * - `fresh: true` bypasses cache lookup — used by admin paths where staleness
 *   is unacceptable (out-of-band R2 mutations).
 * - `excludeGloballyDisabled: true` filters system-scope skills the admin has
 *   globally unpublished. Runtime/user paths set this; admin paths omit it.
 */
export interface SkillListOptions {
  fresh?: boolean;
  excludeGloballyDisabled?: boolean;
}

/** Internal sidecar file (skill root) holding the auto-assigned version tag. */
export const SKILL_VERSION_FILE = ".version";

/** Next monotonic integer revision from the stored value. Noninteger / missing
 *  prior values restart at 1 (defensive — the sidecar we write is always an
 *  integer). Pure. */
export function nextSkillVersion(prev: string | null): string {
  const n = prev ? Number.parseInt(prev.trim(), 10) : 0;
  return String((Number.isFinite(n) ? n : 0) + 1);
}

export interface SkillRegistry {
  configure(deps: SkillRegistryDeps): void;
  getLogger(): Logger;
  init(scope: SkillScope): Promise<void>;
  listMetas(scope: SkillScope, options?: SkillListOptions): Promise<SkillMetadata[]>;
  listMetasAcross(scopes: readonly SkillScope[], options?: SkillListOptions): Promise<SkillMetadata[]>;
  findInScopes(
    name: string,
    scopes: readonly SkillScope[],
    options?: SkillListOptions,
  ): Promise<{ meta: SkillMetadata; scope: SkillScope } | null>;
  readFile(scope: SkillScope, name: string, relPath: string): Promise<{ content: string; path: string } | null>;
  /** Raw bytes, no frontmatter strip — used to materialize a faithful copy of a
   *  skill into the sandbox. Contrast `readFile`, which strips SKILL.md
   *  frontmatter for model display. `null` on not-found / path-rejected. */
  readRawFile(scope: SkillScope, name: string, relPath: string): Promise<string | null>;
  readTree(scope: SkillScope, name: string): Promise<SkillTreeNode[]>;
  writeSkill(scope: SkillScope, name: string, files: SkillFile[]): Promise<void>;
  /** Like `writeSkill`, but auto-assigns the next `.version` revision. The
   *  upload path — returns the new version. */
  writeSkillWithVersion(scope: SkillScope, name: string, files: SkillFile[]): Promise<string>;
  deleteSkill(scope: SkillScope, name: string): Promise<void>;
  invalidate(scope: SkillScope): Promise<void>;
  formatForPrompt(scopes: readonly SkillScope[]): Promise<string>;
}

interface RegistryState {
  storage: SkillStorage;
  cache: SkillMetaCache<SkillMetadata>;
  systemFlagsProvider: SystemFlagsProvider | null;
  log: Logger;
}

// ============================================================================
// Factory
// ============================================================================

export function createSkillRegistry(): SkillRegistry {
  let state: RegistryState | null = null;

  function ensureState(): RegistryState {
    if (!state) {
      throw new Error("skillRegistry not configured — call `skillRegistry.configure(deps)` during startup.");
    }
    return state;
  }

  /** Run async work; on throw, log with the given event and swallow. */
  async function swallow<T>(event: string, ctx: Record<string, unknown>, fn: () => Promise<T>): Promise<T | null> {
    try {
      return await fn();
    } catch (err) {
      ensureState().log.warn(event, { ...ctx, error: err instanceof Error ? err.message : err });
      return null;
    }
  }

  function parseEntries(entries: SkillRawEntry[], scope: SkillScope): SkillMetadata[] {
    const source = sourceOfScope(scope);
    const out: SkillMetadata[] = [];
    for (const entry of entries) {
      const result = parseSkillFromRaw(entry.name, entry.rawSkillMd, source);
      if ("reason" in result) {
        ensureState().log.warn("skill.parse_rejected", { name: entry.name, reason: result.reason });
        continue;
      }
      out.push(result.meta);
    }
    return out;
  }

  async function getDisabledSystemSkills(): Promise<Set<string> | null> {
    const { systemFlagsProvider } = ensureState();
    if (!systemFlagsProvider) return null;
    return swallow("skill.system_flags_failed", {}, systemFlagsProvider);
  }

  // ── Public API ──────────────────────────────────────────────────────────

  function configure(deps: SkillRegistryDeps): void {
    if (state) {
      throw new Error("skillRegistry already configured — configure() must be called exactly once.");
    }
    const log = deps.logger ? deps.logger.child({ module: "skill-registry" }) : noopLogger;
    state = {
      storage: deps.storage,
      cache: deps.cache ?? createInMemorySkillMetaCache<SkillMetadata>(),
      systemFlagsProvider: deps.systemFlagsProvider ?? null,
      log,
    };
    log.info("skill.registry_configured", {
      hasCache: Boolean(deps.cache),
      hasSystemFlags: Boolean(deps.systemFlagsProvider),
    });
  }

  function getLogger(): Logger {
    return ensureState().log;
  }

  /** Pre-warm cache for a scope. Server startup calls for system scope so the
   * first task's L1 prompt fan-out doesn't pay storage latency. */
  async function init(scope: SkillScope): Promise<void> {
    await listMetas(scope);
  }

  /** Cache → storage fallback. Cache backfill happens even when `fresh: true`
   * — admins paying the turn-trip refresh the shared cache as a side effect. */
  async function listMetas(scope: SkillScope, options?: SkillListOptions): Promise<SkillMetadata[]> {
    const { cache, storage } = ensureState();
    let metas: SkillMetadata[] | null = null;

    if (!options?.fresh) {
      metas = await swallow("skill.cache_get_failed", { scope }, () => cache.getScope(scope));
    }

    if (!metas) {
      const entries = await storage.listSkills(scope);
      metas = parseEntries(entries, scope);
      // Overlay the `.version` sidecar (auto-assigned on upload) — this is the
      // agent-facing version tag. Sidecar wins; falls back to the frontmatter
      // `version` for skills with no sidecar (e.g. vendored system skills).
      // Cold-load only: the result (incl. version) is cached below, so instruction
      // injection reads it from cache, not per-turn. `writeSkill` invalidation
      // refreshes it after an upload.
      await Promise.all(
        metas.map(async (m) => {
          const raw = await swallow("skill.version_read_failed", { scope, name: m.name }, () =>
            storage.readFile(scope, m.name, SKILL_VERSION_FILE),
          );
          const v = raw?.trim();
          if (v) m.version = v;
        }),
      );
      ensureState().log.info("skill.scope_loaded", { scope, count: metas.length, fresh: Boolean(options?.fresh) });
      await swallow("skill.cache_set_failed", { scope }, () => cache.setScope(scope, metas!));
    }

    if (options?.excludeGloballyDisabled && scope.kind === "system") {
      const disabled = await getDisabledSystemSkills();
      if (disabled && disabled.size > 0) {
        metas = metas.filter((m) => !disabled.has(m.name));
      }
    }
    return metas;
  }

  /** First scope wins on name collision. Typical order `[system, user]` makes
   * the system lib's `code-review` shadow a user-uploaded one. Reverse order
   * for user-wins semantics. */
  async function listMetasAcross(scopes: readonly SkillScope[], options?: SkillListOptions): Promise<SkillMetadata[]> {
    const results = await Promise.all(scopes.map((s) => listMetas(s, options)));
    const byName = new Map<string, SkillMetadata>();
    for (const metas of results) {
      for (const m of metas) {
        if (!byName.has(m.name)) byName.set(m.name, m);
      }
    }
    return [...byName.values()];
  }

  /** Fan out per-scope reads in parallel; preserve scope-priority order when
   * picking the first hit. The serial RT win is meaningful on cold cache. */
  async function findInScopes(
    name: string,
    scopes: readonly SkillScope[],
    options?: SkillListOptions,
  ): Promise<{ meta: SkillMetadata; scope: SkillScope } | null> {
    const results = await Promise.all(scopes.map(async (scope) => ({ scope, metas: await listMetas(scope, options) })));
    for (const { scope, metas } of results) {
      const meta = metas.find((m) => m.name === name);
      if (meta) return { meta, scope };
    }
    return null;
  }

  /** For `SKILL.md`, returns the body (frontmatter stripped). For any other
   * path, returns content verbatim. `null` on not-found / path-rejected. */
  async function readFile(
    scope: SkillScope,
    name: string,
    relPath: string,
  ): Promise<{ content: string; path: string } | null> {
    const raw = await ensureState().storage.readFile(scope, name, relPath);
    if (raw === null) return null;
    return {
      content: relPath === "SKILL.md" ? stripFrontmatter(raw) : raw,
      path: relPath,
    };
  }

  /** Raw passthrough to storage — no frontmatter strip. See interface doc. */
  async function readRawFile(scope: SkillScope, name: string, relPath: string): Promise<string | null> {
    return ensureState().storage.readFile(scope, name, relPath);
  }

  /** `.version` is an internal sidecar (see writeSkillWithVersion) — hide it
   *  from the UI file tree and from sandbox materialization; it is surfaced as
   *  the version tag, never browsed or executed as a file. */
  async function readTree(scope: SkillScope, name: string): Promise<SkillTreeNode[]> {
    const tree = await ensureState().storage.readTree(scope, name);
    return tree.filter((n) => n.path !== SKILL_VERSION_FILE);
  }

  async function writeSkill(scope: SkillScope, name: string, files: SkillFile[]): Promise<void> {
    if (!isValidSkillName(name)) {
      throw new Error(`Invalid skill name "${name}" (require kebab-case, length <= 64, no '--')`);
    }
    const skillMd = files.find((f) => f.relPath === "SKILL.md");
    if (!skillMd) throw new Error("Upload must include SKILL.md at the skill root");

    const parsed = parseSkillFromRaw(name, skillMd.content, sourceOfScope(scope));
    if ("reason" in parsed) {
      throw new Error(`Invalid SKILL.md: ${parsed.reason}`);
    }

    const { storage, cache, log } = ensureState();
    await storage.writeSkill(scope, name, files);
    await swallow("skill.cache_invalidate_failed", { scope }, () => cache.invalidateScope(scope));
    log.info("skill.uploaded", { name, scope });
  }

  /**
   * Upload path for every write: auto-assign the next `.version` (monotonic
   * integer revision) so every uploaded skill carries a version the agent can
   * watch — no author discipline, uniform for user + system + external skills.
   * Any `.version` in the incoming files is stripped and replaced, so the
   * revision always advances from the currently-stored value. Returns the new
   * version. Callers (`skill-service`, admin) use this instead of `writeSkill`.
   */
  async function writeSkillWithVersion(scope: SkillScope, name: string, files: SkillFile[]): Promise<string> {
    const prev = await readRawFile(scope, name, SKILL_VERSION_FILE);
    const version = nextSkillVersion(prev);
    const updatedAt = new Date().toISOString();
    const withoutVersion = files
      .filter((f) => f.relPath !== SKILL_VERSION_FILE)
      .map((file) =>
        file.relPath === "SKILL.md" ? { ...file, content: updateSkillFrontmatter(file.content, { updatedAt }) } : file,
      );
    await writeSkill(scope, name, [...withoutVersion, { relPath: SKILL_VERSION_FILE, content: version }]);
    return version;
  }

  async function deleteSkill(scope: SkillScope, name: string): Promise<void> {
    const { storage, cache, log } = ensureState();
    await storage.deleteSkill(scope, name);
    await swallow("skill.cache_invalidate_failed", { scope }, () => cache.invalidateScope(scope));
    log.info("skill.deleted", { name, scope });
  }

  /** Manual cache clear — admin "refresh" action surfaces out-of-band R2
   * mutations (CI publish, manual rclone) without waiting for TTL. */
  async function invalidate(scope: SkillScope): Promise<void> {
    const { cache, log } = ensureState();
    await swallow("skill.cache_invalidate_failed", { scope }, () => cache.invalidateScope(scope));
    log.info("skill.invalidated", { scope });
  }

  /** Returns "" when no scope has any skills — caller decides whether to omit
   * the prompt fragment. */
  async function formatForPrompt(scopes: readonly SkillScope[]): Promise<string> {
    const metas = await listMetasAcross(scopes);
    if (metas.length === 0) return "";
    return metas.map((s) => `- **${s.name}**${s.version ? ` (v:${s.version})` : ""}: ${s.description}`).join("\n");
  }

  return {
    configure,
    getLogger,
    init,
    listMetas,
    listMetasAcross,
    findInScopes,
    readFile,
    readRawFile,
    readTree,
    writeSkill,
    writeSkillWithVersion,
    deleteSkill,
    invalidate,
    formatForPrompt,
  };
}

/** Process-wide singleton — call `.configure({...})` from server/desktop startup. */
export const skillRegistry: SkillRegistry = createSkillRegistry();

/** Canonical scope list a runtime agent should see. System wins on name collision. */
export function defaultSkillScopes(userId: string): SkillScope[] {
  return [{ kind: "system" }, { kind: "user", userId }];
}
