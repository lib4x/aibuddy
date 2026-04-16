/**
 * Scoped sandbox — wraps an ISandbox so the consumer operates as if a
 * subdirectory (`prefix`) were the workspace root.
 *
 * Used by the task tool: each subagent gets an isolated `.tasks/{toolCallId}/`
 * scope while sharing the parent sandbox. The subagent sees `/` as its root;
 * all writes/reads are silently rerooted to the prefix. Out-of-scope paths
 * cannot be reached because absolute paths from the consumer are stripped of
 * their leading slash and rejoined onto the scope root.
 *
 * Path translation is bidirectional:
 *   - Input  (consumer → parent): join scopeRoot + stripped(path)
 *   - Output (parent → consumer): strip scopeRoot prefix, return as POSIX
 */

import path from "path";

import type { EditFileResult, FileEntry, GrepResult, LsResult, ReadFileResult, WriteFileResult } from "@zapvol/common";

import type { ISandbox } from "./interfaces";

const isWin = process.platform === "win32";

function caseEq(a: string, b: string): boolean {
  return isWin ? a.toLowerCase() === b.toLowerCase() : a === b;
}

function caseStartsWith(a: string, prefix: string): boolean {
  return isWin ? a.toLowerCase().startsWith(prefix.toLowerCase()) : a.startsWith(prefix);
}

export function createScopedSandbox(parent: ISandbox, prefix: string): ISandbox {
  const scopeRoot = path.normalize(path.join(parent.workspace, prefix));

  /** Subagent view path → real disk path. Absolute paths are treated as
   *  relative to the scope root (chroot semantics). */
  const toReal = (p?: string): string => {
    if (!p?.trim()) return scopeRoot;
    const stripped = path.isAbsolute(p) ? p.replace(/^[/\\]+/, "") : p;
    return path.normalize(path.join(scopeRoot, stripped));
  };

  /** Real disk path → subagent view path (POSIX-style with leading /). */
  const fromReal = (real: string): string => {
    const r = path.normalize(real);
    if (caseEq(r, scopeRoot)) return "/";
    if (caseStartsWith(r, scopeRoot + path.sep)) {
      const rel = r.slice(scopeRoot.length).replace(/\\/g, "/");
      return rel.startsWith("/") ? rel : "/" + rel;
    }
    // Out of scope — shouldn't happen with well-behaved consumers, but if it
    // does (e.g. parent returned an unrelated path), surface as-is rather
    // than silently masking.
    return real.replace(/\\/g, "/");
  };

  const translateEntry = (e: FileEntry): FileEntry => ({ ...e, path: fromReal(e.path) });

  return {
    get id() {
      return `${parent.id}:${prefix}`;
    },
    get name() {
      return `${parent.name}/${prefix}`;
    },
    get type() {
      return parent.type;
    },
    /** Subagent sees `/` as workspace root. */
    get workspace() {
      return "/";
    },
    get capabilities() {
      return parent.capabilities;
    },
    get summary() {
      return parent.summary;
    },
    get skillsDir() {
      return parent.skillsDir;
    },

    async ensureReady() {
      await parent.ensureReady();
      return this;
    },

    async ls(options) {
      const result = await parent.ls({ ...options, path: toReal(options.path) });
      const translated: LsResult = {
        ...result,
        path: fromReal(result.path),
        entries: result.entries.map(translateEntry),
      };
      return translated;
    },

    async readFile(options) {
      const result = await parent.readFile({ ...options, path: toReal(options.path) });
      const translated: ReadFileResult = { ...result, path: fromReal(result.path) };
      return translated;
    },

    async writeFile(options) {
      const result = await parent.writeFile({ ...options, path: toReal(options.path) });
      const translated: WriteFileResult = { ...result, path: fromReal(result.path) };
      return translated;
    },

    async editFile(options) {
      const result = await parent.editFile({ ...options, path: toReal(options.path) });
      const translated: EditFileResult = { ...result, path: fromReal(result.path) };
      return translated;
    },

    async glob(options) {
      const result = await parent.glob({
        ...options,
        workspace: options.workspace ? toReal(options.workspace) : scopeRoot,
      });
      return {
        ...result,
        cwd: fromReal(result.cwd),
        matches: result.matches.map((m) => ({ ...m, path: fromReal(m.path) })),
      };
    },

    async grep(options) {
      const result = await parent.grep({ ...options, path: toReal(options.path) });
      const base: GrepResult = { ...result, searchPath: fromReal(result.searchPath) };
      if (base.outputMode === "files_with_matches") {
        return { ...base, files: base.files.map(fromReal) };
      }
      if (base.outputMode === "count") {
        return { ...base, counts: base.counts.map((c) => ({ ...c, file: fromReal(c.file) })) };
      }
      return { ...base, matches: base.matches.map((m) => ({ ...m, file: fromReal(m.file) })) };
    },

    async getFileInfo(p) {
      const result = await parent.getFileInfo(toReal(p));
      return result ? translateEntry(result) : null;
    },

    async execute(options) {
      return parent.execute({
        ...options,
        cwd: options.cwd ? toReal(options.cwd) : scopeRoot,
      });
    },

    async runCode(options) {
      return parent.runCode(options);
    },
  };
}
