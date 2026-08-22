/**
 * Skill sandbox mount — copy a skill's files from the authoritative store
 * (SkillStorage, via skillRegistry) into the task sandbox, so the agent can both
 * READ a skill's instructions and RUN its scripts from one runtime home.
 *
 * Why the sandbox is the runtime home:
 *   The store (R2 on server / FS on desktop) is authoritative for a skill's
 *   definition, but it is not executable — `shell` can only run files that
 *   physically exist in the sandbox workspace. If instructions are read from the
 *   store while scripts live only in the store, a SKILL.md that says
 *   `python scripts/extract.py` is unreachable. So on first activation the whole
 *   skill directory is copied into `<workspace>/.skills/<name>/`; from then on
 *   `view_skill` reads and `shell` runs against the same on-disk copy.
 *
 * Mount is workspace-relative (`.skills/...`, no leading slash): the sandbox
 * clamps every path under its workspace root (see `resolvePath`), so an
 * out-of-workspace mount would silently collapse to the root. Dot-prefixed to
 * keep skill files out of the agent's own working set in `glob` / `ls`.
 *
 * Lazy + once-per-turn: the copy is triggered on first `view_skill` of a skill
 * and memoized by `createSkillCopyTracker` so concurrent tool calls and repeat
 * views share a single copy. A `/skill-name` activation reaches the same gate —
 * its injected reminder directs the model to `view_skill`.
 *
 * Faithful copy: files are read RAW (`skillRegistry.readRawFile`, no frontmatter
 * strip) so the sandbox mirrors the store exactly. `view_skill` strips SKILL.md
 * frontmatter for model display at read time, not here.
 */

import type { SkillScope, SkillTreeNode } from "@aibuddy/common";

import type { ISandbox } from "@aibuddy/sandbox";
import type { Logger } from "@aibuddy/logger";
import { noopLogger } from "@aibuddy/logger";
import { skillRegistry } from "./skill-registry";

/** Workspace-relative directory holding copied skills inside the sandbox. */
export const SANDBOX_SKILLS_DIR = ".skills";

/** Workspace-relative path of a file inside a copied skill (relPath omitted → the skill dir). */
export function skillMountPath(name: string, relPath = ""): string {
  return relPath ? `${SANDBOX_SKILLS_DIR}/${name}/${relPath}` : `${SANDBOX_SKILLS_DIR}/${name}`;
}

/** Flatten a skill tree into file relPaths (directories carry no bytes). */
function collectFilePaths(nodes: readonly SkillTreeNode[]): string[] {
  const out: string[] = [];
  const walk = (ns: readonly SkillTreeNode[]): void => {
    for (const n of ns) {
      if (n.type === "file") out.push(n.path);
      else if (n.children) walk(n.children);
    }
  };
  walk(nodes);
  return out;
}

/**
 * Copy every file of one skill from the store into the sandbox skills mount.
 * Throws on a hard failure (storage down, sandbox write rejected) so the caller
 * can surface it as a terminal tool error rather than silently half-copy.
 */
export async function copySkillIntoSandbox(params: {
  sandbox: ISandbox;
  scope: SkillScope;
  name: string;
  signal?: AbortSignal;
  log?: Logger;
}): Promise<void> {
  const { sandbox, scope, name, signal } = params;
  const log = params.log ?? noopLogger;

  const tree = await skillRegistry.readTree(scope, name);
  const files = collectFilePaths(tree);
  if (files.length === 0) {
    log.warn("skill.copy_empty", { name });
    return;
  }

  for (const relPath of files) {
    signal?.throwIfAborted();
    const raw = await skillRegistry.readRawFile(scope, name, relPath);
    if (raw === null) continue; // tree/file race — the tree listed it, the read missed; skip
    await sandbox.writeFile({ path: skillMountPath(name, relPath), content: raw, createDirs: true, signal });
  }
  log.info("skill.copied", { name, fileCount: files.length });
}

/**
 * Per-turn memo so each skill is copied into the sandbox exactly once per agent
 * turn, even under concurrent `view_skill` calls. Mirrors `createSkillActivations`'
 * "lives one turn" lifecycle. A failed copy is evicted so a later call may retry.
 */
export interface SkillCopyTracker {
  copyOnce(name: string, run: () => Promise<void>): Promise<void>;
}

export function createSkillCopyTracker(): SkillCopyTracker {
  const inFlight = new Map<string, Promise<void>>();
  return {
    copyOnce(name, run) {
      const existing = inFlight.get(name);
      if (existing) return existing;
      const p = run().catch((err: unknown) => {
        inFlight.delete(name); // don't poison the memo — allow a retry next call
        throw err;
      });
      inFlight.set(name, p);
      return p;
    },
  };
}
