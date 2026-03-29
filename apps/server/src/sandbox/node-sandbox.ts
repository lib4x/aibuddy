/**
 * Node sandbox — local filesystem + shell execution.
 *
 * Ported from myna's NodeSandbox. Used for development and desktop.
 * Implements ISandbox interface from agent-core.
 */

import { spawn } from "child_process";
import fs from "fs";
import fsp from "fs/promises";
import os from "os";
import path from "path";

import type {
  EditFileOptions,
  EditFileResult,
  ExecutionResult,
  FileEntry,
  FileMatch,
  GlobOptions,
  GrepOptions,
  GrepResult,
  LsOptions,
  LsResult,
  ReadFileOptions,
  ReadFileResult,
  SandboxCapabilities,
  TextMatch,
  WriteFileOptions,
  WriteFileResult,
} from "@zapvol/common";
import type { ISandbox, SandboxSummary, SandboxType } from "@zapvol/agent-core";

import { createLogger } from "@/lib/logger";

import { JupyterKernelClient } from "./jupyter-client";

const log = createLogger("node-sandbox");

function getDefaultWorkspace(): string {
  return process.env.NODE_SANDBOX_WORKSPACE || path.join(os.homedir(), "zapvol-sandbox");
}

export class NodeSandbox implements ISandbox {
  readonly type: SandboxType = "node";
  private readonly workspacePath: string;
  private readonly jupyterUrl: string | undefined;
  private jupyterClient: JupyterKernelClient | null = null;

  constructor(workspace?: string) {
    this.workspacePath = workspace || getDefaultWorkspace();
    this.jupyterUrl = process.env.NODE_SANDBOX_JUPYTER_URL;
  }

  get id(): string {
    return this.workspacePath;
  }
  get name(): string {
    return path.basename(this.workspacePath);
  }
  get workspace(): string {
    return this.workspacePath;
  }
  get skillsDir(): string | undefined {
    return process.env.SKILLS_DIR || path.resolve(process.cwd(), "../../skills");
  }

  get capabilities(): SandboxCapabilities {
    return { runCode: !!this.jupyterUrl, shell: true, fileOps: true };
  }

  get summary(): SandboxSummary {
    return {
      runtime: process.platform === "win32" ? "Node Local (Windows)" : "Node Local",
      platform: process.platform,
    };
  }

  async ensureReady(): Promise<ISandbox> {
    try {
      await fsp.access(this.workspacePath);
    } catch {
      await fsp.mkdir(this.workspacePath, { recursive: true });
    }
    log.info("sandbox.ready", { workspace: this.workspacePath });
    return this;
  }

  // ============================================================================
  // Path resolution — prevent path traversal
  // ============================================================================

  private resolvePath(inputPath: string): string {
    if (!inputPath?.trim()) return this.workspacePath;
    const absolute = path.isAbsolute(inputPath) ? inputPath : path.join(this.workspacePath, inputPath);
    const normalized = path.normalize(absolute);

    // Allow workspace and skillsDir
    if (normalized.startsWith(this.workspacePath)) return normalized;
    if (this.skillsDir && normalized.startsWith(this.skillsDir)) return normalized;

    throw new Error(`Path "${inputPath}" is outside sandbox boundary`);
  }

  // ============================================================================
  // File operations
  // ============================================================================

  async ls(options: LsOptions): Promise<LsResult> {
    const resolved = this.resolvePath(options.path || "");
    try {
      await fsp.access(resolved);
    } catch {
      return { path: resolved, entries: [], totalCount: 0, totalFiles: 0, totalDirectories: 0 };
    }

    const entries: FileEntry[] = [];
    const names = await fsp.readdir(resolved);
    for (const name of names) {
      const full = path.join(resolved, name);
      try {
        const stat = await fsp.stat(full);
        entries.push({
          name,
          path: full,
          type: stat.isDirectory() ? "directory" : stat.isSymbolicLink() ? "symlink" : "file",
          size: stat.isFile() ? stat.size : undefined,
          modifiedAt: stat.mtime,
          isHidden: name.startsWith("."),
        });
        if (options.recursive && stat.isDirectory()) {
          const sub = await this.ls({ path: full, recursive: true });
          entries.push(...sub.entries);
        }
      } catch {
        /* skip inaccessible */
      }
    }

    return {
      path: resolved,
      entries,
      totalCount: entries.length,
      totalFiles: entries.filter((e) => e.type === "file").length,
      totalDirectories: entries.filter((e) => e.type === "directory").length,
    };
  }

  async readFile(options: ReadFileOptions): Promise<ReadFileResult> {
    const resolved = this.resolvePath(options.path);
    const content = await fsp.readFile(resolved, (options.encoding as BufferEncoding) || "utf8");
    const lines = content.split("\n");
    const offset = options.offset ?? 0;
    const limit = options.limit ?? 500;
    const sliced = lines.slice(offset, offset + limit);

    return {
      path: resolved,
      content: sliced.join("\n"),
      size: Buffer.byteLength(content),
      encoding: options.encoding || "utf8",
      offset,
      limit,
      totalLines: lines.length,
      linesRead: sliced.length,
    };
  }

  async writeFile(options: WriteFileOptions): Promise<WriteFileResult> {
    const resolved = this.resolvePath(options.path);
    if (options.createDirs !== false) {
      await fsp.mkdir(path.dirname(resolved), { recursive: true });
    }
    const existed = fs.existsSync(resolved);
    const content = typeof options.content === "string" ? options.content : options.content;
    await fsp.writeFile(resolved, content, (options.encoding as BufferEncoding) || "utf8");

    return {
      path: resolved,
      bytesWritten: Buffer.byteLength(content),
      created: !existed,
    };
  }

  async editFile(options: EditFileOptions): Promise<EditFileResult> {
    const resolved = this.resolvePath(options.path);
    let content = await fsp.readFile(resolved, "utf8");
    let totalChanges = 0;
    const originalLines = content.split("\n").length;

    for (const op of options.operations) {
      const searchStr = typeof op.search === "string" ? op.search : op.search.source;
      if (op.all) {
        const before = content;
        content = content.replaceAll(searchStr, op.replace);
        if (content !== before) totalChanges++;
      } else {
        const idx = content.indexOf(searchStr);
        if (idx === -1) throw new Error(`old_string not found in file: ${searchStr.slice(0, 50)}...`);
        content = content.slice(0, idx) + op.replace + content.slice(idx + searchStr.length);
        totalChanges++;
      }
    }

    await fsp.writeFile(resolved, content, "utf8");
    const newLines = content.split("\n").length;

    return {
      path: resolved,
      operationsApplied: totalChanges,
      linesChanged: Math.abs(newLines - originalLines),
      diff: `${totalChanges} operation(s) applied`,
    };
  }

  async glob(
    options: GlobOptions,
  ): Promise<{ pattern: string; cwd: string; matches: FileMatch[]; totalMatches: number; truncated: boolean }> {
    // Dynamic import fast-glob
    const fg = (await import("fast-glob")).default;
    const cwd = options.workspace || this.workspacePath;
    const limit = options.maxResults ?? 1000;
    const rawMatches = await fg(options.pattern, { cwd, absolute: true, onlyFiles: false, dot: true });

    const truncated = rawMatches.length > limit;
    const candidates = rawMatches.slice(0, limit);
    const matches: FileMatch[] = [];

    for (const m of candidates) {
      try {
        const stat = await fsp.stat(m);
        matches.push({
          path: m,
          relativePath: path.relative(cwd, m).replace(/\\/g, "/"),
          type: stat.isDirectory() ? "directory" : "file",
        });
      } catch {
        /* skip */
      }
    }

    return { pattern: options.pattern, cwd, matches, totalMatches: rawMatches.length, truncated };
  }

  async grep(options: GrepOptions): Promise<GrepResult> {
    const searchPath = this.resolvePath(options.path || "");
    const ignoreCase = options.ignoreCase ?? false;
    const maxMatches = options.maxMatches ?? 1000;
    const outputMode = options.outputMode ?? "files_with_matches";

    const escaped = options.pattern.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const regex = new RegExp(escaped, ignoreCase ? "gi" : "g");

    const matches: TextMatch[] = [];
    const fileSet = new Set<string>();
    const counts: Array<{ file: string; count: number }> = [];
    let filesSearched = 0;

    const processFile = async (filePath: string) => {
      try {
        const content = await fsp.readFile(filePath, "utf8");
        const lines = content.split("\n");
        filesSearched++;
        let fileCount = 0;

        for (let i = 0; i < lines.length; i++) {
          regex.lastIndex = 0;
          const match = regex.exec(lines[i]);
          if (match) {
            fileSet.add(filePath);
            fileCount++;
            matches.push({ file: filePath, line: i + 1, content: lines[i].trim(), matchedText: match[0] });
            if (matches.length >= maxMatches) return false;
          }
        }
        if (fileCount > 0) counts.push({ file: filePath, count: fileCount });
      } catch {
        /* skip binary */
      }
      return true;
    };

    const walk = async (dir: string): Promise<boolean> => {
      try {
        const names = await fsp.readdir(dir);
        for (const name of names) {
          if (name.startsWith(".") || name === "node_modules") continue;
          const full = path.join(dir, name);
          const stat = await fsp.lstat(full);
          if (stat.isDirectory()) {
            if (!(await walk(full))) return false;
          } else if (stat.isFile()) {
            if (!(await processFile(full))) return false;
          }
        }
      } catch {
        /* skip */
      }
      return true;
    };

    await walk(searchPath);
    const truncated = matches.length >= maxMatches;
    const base = { pattern: options.pattern, searchPath, totalMatches: matches.length, filesSearched, truncated };

    if (outputMode === "files_with_matches") return { ...base, outputMode, files: [...fileSet] };
    if (outputMode === "count") return { ...base, outputMode, counts };
    return { ...base, outputMode: "content", matches };
  }

  async getFileInfo(inputPath: string): Promise<FileEntry | null> {
    const resolved = this.resolvePath(inputPath);
    try {
      const stat = await fsp.stat(resolved);
      return {
        name: path.basename(resolved),
        path: resolved,
        type: stat.isDirectory() ? "directory" : "file",
        size: stat.isFile() ? stat.size : undefined,
        modifiedAt: stat.mtime,
        isHidden: path.basename(resolved).startsWith("."),
      };
    } catch {
      return null;
    }
  }

  // ============================================================================
  // Shell execution
  // ============================================================================

  async execute(options: {
    command: string;
    timeout?: number;
    cwd?: string;
    onStdout?: (line: string) => void;
    onStderr?: (line: string) => void;
  }): Promise<ExecutionResult> {
    const isWin = process.platform === "win32";
    const cmd = isWin ? "cmd" : "sh";
    const args = isWin ? ["/c", options.command] : ["-c", options.command];

    return this.spawnWithStreaming(cmd, args, {
      cwd: options.cwd ?? this.workspacePath,
      timeoutMs: options.timeout ? options.timeout * 1000 : 30000,
      onStdout: options.onStdout,
      onStderr: options.onStderr,
    });
  }

  // ============================================================================
  // Code execution (stub — requires Jupyter)
  // ============================================================================

  private getJupyterClient(): JupyterKernelClient {
    if (!this.jupyterClient) {
      if (!this.jupyterUrl) throw new Error("NODE_SANDBOX_JUPYTER_URL is not set");
      this.jupyterClient = new JupyterKernelClient(this.jupyterUrl, process.env.NODE_SANDBOX_JUPYTER_TOKEN);
    }
    return this.jupyterClient;
  }

  async runCode(options: {
    code: string;
    language?: string;
    onStdout?: (line: string) => void;
    onStderr?: (line: string) => void;
    onArtifact?: (artifact: unknown) => void;
  }): Promise<{ exitCode: number; output: string; artifacts: unknown[]; hasError: boolean }> {
    if (this.jupyterUrl) {
      return this.runCodeViaJupyter(options);
    }
    // Fallback: python -c via shell
    const result = await this.execute({
      command: `python -c ${JSON.stringify(options.code)}`,
      timeout: 30,
      onStdout: options.onStdout,
      onStderr: options.onStderr,
    });
    return {
      exitCode: result.exitCode,
      output: result.result,
      artifacts: [],
      hasError: result.exitCode !== 0,
    };
  }

  private async runCodeViaJupyter(options: {
    code: string;
    onStdout?: (line: string) => void;
    onStderr?: (line: string) => void;
    onArtifact?: (artifact: unknown) => void;
  }): Promise<{ exitCode: number; output: string; artifacts: unknown[]; hasError: boolean }> {
    const client = this.getJupyterClient();
    const workspaceEscaped = this.workspace.replace(/\\/g, "\\\\").replace(/'/g, "\\'");
    const chdirCode = `import os; os.chdir('${workspaceEscaped}')\n`;

    const result = await client.executeCode(chdirCode + options.code, {
      onStdout: options.onStdout,
      onStderr: options.onStderr,
      onResult: options.onArtifact,
      timeout: 60,
    });

    return {
      exitCode: result.exitCode,
      output: result.result,
      artifacts: result.artifacts ?? [],
      hasError: result.exitCode !== 0,
    };
  }

  // ============================================================================
  // Internal
  // ============================================================================

  private spawnWithStreaming(
    cmd: string,
    args: string[],
    opts: { cwd: string; timeoutMs?: number; onStdout?: (line: string) => void; onStderr?: (line: string) => void },
  ): Promise<ExecutionResult> {
    return new Promise((resolve) => {
      const child = spawn(cmd, args, { cwd: opts.cwd, env: process.env });
      let stdout = "";
      let stderr = "";
      let stdoutBuf = "";
      let stderrBuf = "";

      const flush = (buf: string, cb?: (line: string) => void): string => {
        const lines = buf.split("\n");
        const last = lines.pop() ?? "";
        for (const line of lines) if (line && cb) cb(line);
        return last;
      };

      child.stdout?.on("data", (data) => {
        const str = String(data);
        stdout += str;
        stdoutBuf = flush(stdoutBuf + str, opts.onStdout);
      });
      child.stderr?.on("data", (data) => {
        const str = String(data);
        stderr += str;
        stderrBuf = flush(stderrBuf + str, opts.onStderr);
      });

      const timer = opts.timeoutMs ? setTimeout(() => child.kill("SIGTERM"), opts.timeoutMs) : undefined;

      child.on("close", (code) => {
        if (timer) clearTimeout(timer);
        if (stdoutBuf && opts.onStdout) opts.onStdout(stdoutBuf);
        if (stderrBuf && opts.onStderr) opts.onStderr(stderrBuf);
        resolve({
          exitCode: code ?? 1,
          result: [stdout, stderr].filter(Boolean).join("\n"),
        });
      });
    });
  }
}
