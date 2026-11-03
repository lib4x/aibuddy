/**
 * Node sandbox — local filesystem + shell execution.
 *
 * Ported from myna's NodeSandbox. Used for development and desktop.
 * Implements ISandbox interface.
 */

import { spawn } from "child_process";
import fs from "fs";
import fsp from "fs/promises";
import path from "path";
import { StringDecoder } from "string_decoder";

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
  TextMatch,
  WriteFileOptions,
  WriteFileResult,
} from "@aibuddy/common";
import { getLogger } from "@aibuddy/logger";

import type { ISandbox, SandboxSummary, SandboxType } from "../interfaces";
import { getNodeWorkspace } from "../sandbox-utils";

const log = getLogger("node-sandbox");

const isWin = process.platform === "win32";

/**
 * Windows 下解析使用哪个 PowerShell 可执行文件，进程级缓存一次（运行期不变）。
 *
 * - `pwsh`       —— PowerShell 7+（跨平台版，单独安装），优先；语义与 Linux sandbox 更一致。
 * - `powershell` —— Windows PowerShell 5.1（系统自带，一定存在），回退兜底。
 *
 * 注意：`powershell` 和 `pwsh` 是两个不同的 exe，并存。`spawn("powershell")` 永远是 5.1，
 * 即使机器上装了 7.x —— 必须显式探测 `pwsh` 才能用上新版。`;` 链式分隔符在两版本下都成立，
 * 所以 shell prompt 无需关心最终解析到哪个版本。
 */
let winShellPromise: Promise<string> | null = null;
function resolveWinShell(): Promise<string> {
  if (winShellPromise) return winShellPromise;
  winShellPromise = new Promise<string>((resolve) => {
    const probe = spawn("pwsh", ["-NoProfile", "-Command", "exit 0"]);
    probe.on("error", () => resolve("powershell")); // ENOENT → 没装 7.x，回退 5.1
    probe.on("close", (code) => resolve(code === 0 ? "pwsh" : "powershell"));
  });
  return winShellPromise;
}

/** 判断路径是否在给定根目录（含自身）之下；Windows 下使用大小写不敏感比较 */
function isUnderRoot(normalized: string, root: string): boolean {
  const n = isWin ? normalized.toLowerCase() : normalized;
  const r = isWin ? root.toLowerCase() : root;
  return n === r || n.startsWith(r + path.sep);
}

export class NodeSandbox implements ISandbox {
  readonly type: SandboxType = "node";
  private readonly workspacePath: string;

  constructor(id?: string, workspace?: string) {
    this.workspacePath = path.normalize(workspace || getNodeWorkspace(id));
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

  /**
   * 解析路径：将相对路径转换为绝对路径，并验证边界。
   * 对齐 myna 的 resolveLocalPath：越界时静默回退到 workspace，而非抛异常。
   * Windows 下使用大小写不敏感比较，避免路径分隔符不一致导致误判。
   */
  private resolvePath(inputPath: string): string {
    if (!inputPath?.trim()) return this.workspacePath;
    const absolute = path.isAbsolute(inputPath) ? inputPath : path.join(this.workspacePath, inputPath);
    const normalized = path.normalize(absolute);

    if (isUnderRoot(normalized, this.workspacePath)) return normalized;

    return this.workspacePath;
  }

  // ============================================================================
  // File operations
  // ============================================================================

  async ls(options: LsOptions & { signal?: AbortSignal }): Promise<LsResult> {
    const resolved = this.resolvePath(options.path || "");
    try {
      await fsp.access(resolved);
    } catch {
      return { path: resolved, entries: [], totalCount: 0, totalFiles: 0, totalDirectories: 0 };
    }

    const entries: FileEntry[] = [];
    const names = await fsp.readdir(resolved);
    for (const name of names) {
      options.signal?.throwIfAborted();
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
          const sub = await this.ls({ path: full, recursive: true, signal: options.signal });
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

  async readFile(options: ReadFileOptions & { signal?: AbortSignal }): Promise<ReadFileResult> {
    const resolved = this.resolvePath(options.path);
    // fsp.readFile 原生支持 `{ signal }`(Node 16+),abort 时抛 AbortError,正好被
    // tool 层 catch → executeToolCall 转 tool-error,step 推进。
    const content = await fsp.readFile(resolved, {
      encoding: (options.encoding as BufferEncoding) || "utf8",
      signal: options.signal,
    });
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

  async writeFile(options: WriteFileOptions & { signal?: AbortSignal }): Promise<WriteFileResult> {
    const resolved = this.resolvePath(options.path);
    // An empty / "." / "/" path resolves to the workspace root, and any path that
    // is an existing directory would make fsp.writeFile raise a raw EISDIR. Surface
    // a clear, actionable error instead so the model retries with a real filename.
    if (resolved === this.workspacePath || (fs.existsSync(resolved) && fs.statSync(resolved).isDirectory())) {
      throw new Error(
        `write_file needs a file path — "${options.path}" resolves to a directory (${resolved}). Include a filename.`,
      );
    }
    if (options.createDirs !== false) {
      await fsp.mkdir(path.dirname(resolved), { recursive: true });
    }
    const existed = fs.existsSync(resolved);
    const content = typeof options.content === "string" ? options.content : options.content;
    await fsp.writeFile(resolved, content, {
      encoding: (options.encoding as BufferEncoding) || "utf8",
      signal: options.signal,
    });

    return {
      path: resolved,
      bytesWritten: Buffer.byteLength(content),
      created: !existed,
    };
  }

  async editFile(options: EditFileOptions & { signal?: AbortSignal }): Promise<EditFileResult> {
    const resolved = this.resolvePath(options.path);
    let content = await fsp.readFile(resolved, { encoding: "utf8", signal: options.signal });
    let totalChanges = 0;
    const originalLines = content.split("\n").length;

    for (const op of options.operations) {
      options.signal?.throwIfAborted();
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

    await fsp.writeFile(resolved, content, { encoding: "utf8", signal: options.signal });
    const newLines = content.split("\n").length;

    return {
      path: resolved,
      operationsApplied: totalChanges,
      linesChanged: Math.abs(newLines - originalLines),
      diff: `${totalChanges} operation(s) applied`,
    };
  }

  async glob(
    options: GlobOptions & { signal?: AbortSignal },
  ): Promise<{ pattern: string; cwd: string; matches: FileMatch[]; totalMatches: number; truncated: boolean }> {
    const fg = (await import("fast-glob")).default;
    const cwd = options.workspace || this.workspacePath;
    const limit = options.maxResults ?? 1000;
    // fast-glob 没有 signal 选项;主要风险在巨型 tree 上的扫描时间,signal 用于
    // 后置 stat 循环的 abort 检查(及让 caller 提前从 await 解锁)。
    const rawMatches = await fg(options.pattern, { cwd, absolute: true, onlyFiles: false, dot: true });
    options.signal?.throwIfAborted();

    const truncated = rawMatches.length > limit;
    const candidates = rawMatches.slice(0, limit);
    const matches: FileMatch[] = [];

    for (const m of candidates) {
      options.signal?.throwIfAborted();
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

  async grep(options: GrepOptions & { signal?: AbortSignal }): Promise<GrepResult> {
    const searchPath = this.resolvePath(options.path || "");
    const ignoreCase = options.ignoreCase ?? false;
    const maxMatches = options.maxMatches ?? 1000;
    const outputMode = options.outputMode ?? "files_with_matches";
    const signal = options.signal;

    const escaped = options.pattern.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const regex = new RegExp(escaped, ignoreCase ? "gi" : "g");

    const matches: TextMatch[] = [];
    const fileSet = new Set<string>();
    const counts: Array<{ file: string; count: number }> = [];
    let filesSearched = 0;

    const processFile = async (filePath: string) => {
      try {
        const content = await fsp.readFile(filePath, { encoding: "utf8", signal });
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
          signal?.throwIfAborted();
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

  async getFileInfo(inputPath: string, _options?: { signal?: AbortSignal }): Promise<FileEntry | null> {
    // fsp.stat 是单次系统调用,毫秒级;signal 仅为接口对齐,实际不需要插桩。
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
    signal?: AbortSignal;
    onStdout?: (line: string) => void;
    onStderr?: (line: string) => void;
  }): Promise<ExecutionResult> {
    // Windows 下用 PowerShell 当 shell（而非 cmd.exe），这样 PowerShell cmdlet
    // （Remove-Item / Get-ChildItem 等）能直接执行，调用方无需再套 `powershell -Command "..."` 壳。
    // 优先解析到 pwsh(7+)，没装才回退 powershell(5.1)。-NoProfile 跳过用户 profile
    // （更快、无副作用）；-Command 后接整条命令，与 `cmd /c` 一一对应。
    const cmd = isWin ? await resolveWinShell() : "sh";
    const args = isWin ? ["-NoProfile", "-Command", options.command] : ["-c", options.command];

    return this.spawnWithStreaming(cmd, args, {
      cwd: options.cwd ?? this.workspacePath,
      timeoutMs: options.timeout ? options.timeout * 1000 : 30000,
      signal: options.signal,
      onStdout: options.onStdout,
      onStderr: options.onStderr,
    });
  }

  // ============================================================================
  // Internal
  // ============================================================================

  private spawnWithStreaming(
    cmd: string,
    args: string[],
    opts: {
      cwd: string;
      timeoutMs?: number;
      signal?: AbortSignal;
      onStdout?: (line: string) => void;
      onStderr?: (line: string) => void;
    },
  ): Promise<ExecutionResult> {
    return new Promise((resolve, reject) => {
      // 上游 signal 已 abort:不要 spawn,立即 reject。spawn 之后再 abort 由
      // child_process 的 `{ signal }` 自动 SIGTERM 处理。
      if (opts.signal?.aborted) {
        reject(new DOMException("Aborted", "AbortError"));
        return;
      }
      const child = spawn(cmd, args, {
        cwd: opts.cwd,
        // 强制子进程 stdio 走 UTF-8,让中文 / 非 ASCII 输出正确回传。Windows 上 Python 对
        // 管道 stdout 默认用 locale ANSI 码页(如 cp936/GBK)编码,而下面按 UTF-8 解码 —— 不设
        // 这两个变量,GBK 字节被当 UTF-8 解就塌成 U+FFFD(`�`)。PYTHONUTF8=1(PEP 540)让
        // CPython 3.7+ 无视 locale 恒用 UTF-8;PYTHONIOENCODING=utf-8 兜底更老的解释器。
        // Linux/macOS 本就 UTF-8,设了是 no-op、无副作用。pwsh 7 对未捕获的原生 stdout 原样透传字节。
        env: { ...process.env, PYTHONUTF8: "1", PYTHONIOENCODING: "utf-8" },
        signal: opts.signal,
      });
      let stdout = "";
      let stderr = "";
      let stdoutBuf = "";
      let stderrBuf = "";
      // 跨 chunk 边界解 UTF-8:一个多字节字符若正好被劈到相邻两个 `data` 事件里,
      // 逐 chunk 的 `String(data)` 会把它各解成 U+FFFD。StringDecoder 缓冲住半个字符,下个 chunk 再拼。
      const stdoutDecoder = new StringDecoder("utf8");
      const stderrDecoder = new StringDecoder("utf8");

      const flush = (buf: string, cb?: (line: string) => void): string => {
        const lines = buf.split("\n");
        const last = lines.pop() ?? "";
        for (const line of lines) if (line && cb) cb(line);
        return last;
      };

      child.stdout?.on("data", (data: Buffer) => {
        const str = stdoutDecoder.write(data);
        if (!str) return; // chunk 结束在半个字符处 —— 已缓冲,等下个 chunk
        stdout += str;
        stdoutBuf = flush(stdoutBuf + str, opts.onStdout);
      });
      child.stderr?.on("data", (data: Buffer) => {
        const str = stderrDecoder.write(data);
        if (!str) return;
        stderr += str;
        stderrBuf = flush(stderrBuf + str, opts.onStderr);
      });

      const timer = opts.timeoutMs ? setTimeout(() => child.kill("SIGTERM"), opts.timeoutMs) : undefined;

      // child_process 的 `{ signal }` abort 时会触发 'error' 事件(AbortError);
      // 不传 'error' 处理器会 unhandled。
      child.on("error", (err) => {
        if (timer) clearTimeout(timer);
        reject(err);
      });

      child.on("close", (code) => {
        if (timer) clearTimeout(timer);
        // 排空 decoder 里残留的字节(流尾恰好停在半个字符时)。
        const stdoutTail = stdoutDecoder.end();
        if (stdoutTail) {
          stdout += stdoutTail;
          stdoutBuf = flush(stdoutBuf + stdoutTail, opts.onStdout);
        }
        const stderrTail = stderrDecoder.end();
        if (stderrTail) {
          stderr += stderrTail;
          stderrBuf = flush(stderrBuf + stderrTail, opts.onStderr);
        }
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
