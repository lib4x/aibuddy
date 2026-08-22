/**
 * Memory Service — AI agent 跨会话持久记忆的**逻辑层**。
 *
 * 负责记忆领域逻辑:.md + YAML frontmatter 解析、MEMORY.md 索引、类型校验、manifest、
 * 各种 cap。存储经 `MemoryStore` port(list/read/write/delete)—— 后端可为 fs /
 * R2 / DB,本层与之无关。作用域(谁的记忆)由 store 实现负责。
 */

import matter from "gray-matter";

import type { MemoryFile, MemoryHeader, MemoryType } from "@aibuddy/common";

import { noopLogger, type Logger } from "@aibuddy/logger";
import { openUserMemoryStore, type MemoryStore } from "./memory-store";

const INDEX_FILE = "MEMORY.md";
const MAX_FILES = 200;
const MAX_INDEX_LINES = 200;
const MAX_INDEX_BYTES = 25 * 1024;
const FRONTMATTER_MAX_LINES = 30;
const VALID_TYPES: readonly MemoryType[] = ["user", "feedback", "project", "reference"];

function ensureMdExtension(filename: string): string {
  return filename.endsWith(".md") ? filename : filename + ".md";
}

function buildFileContent(file: MemoryFile): string {
  return [
    "---",
    `name: ${file.name}`,
    `description: ${file.description}`,
    `type: ${file.type}`,
    "---",
    "",
    file.content,
  ].join("\n");
}

function parseHeader(filename: string, raw: string, mtimeMs: number): MemoryHeader | null {
  try {
    const { data } = matter(raw);
    const type = data.type as string;
    if (!data.name || !data.description || !VALID_TYPES.includes(type as MemoryType)) return null;
    return {
      filename,
      name: String(data.name),
      description: String(data.description),
      type: type as MemoryType,
      mtimeMs,
    };
  } catch {
    return null;
  }
}

export function createMemoryService(deps: { store: MemoryStore; log?: Logger }) {
  const { store, log = noopLogger } = deps;

  /**
   * 列出全部记忆文件(除 MEMORY.md),解析 frontmatter header。
   * 按 mtime 倒序,cap 在 MAX_FILES。
   */
  async function scanMemories(): Promise<MemoryHeader[]> {
    const entries = (await store.list())
      .filter((e) => e.filename !== INDEX_FILE)
      .sort((a, b) => b.mtimeMs - a.mtimeMs)
      .slice(0, MAX_FILES);

    const headers: MemoryHeader[] = [];
    await Promise.all(
      entries.map(async (entry) => {
        const raw = await store.read(entry.filename, { maxLines: FRONTMATTER_MAX_LINES });
        if (raw === null) return;
        const header = parseHeader(entry.filename, raw, entry.mtimeMs);
        if (header) headers.push(header);
      }),
    );

    return headers.sort((a, b) => b.mtimeMs - a.mtimeMs);
  }

  async function rebuildIndex(): Promise<void> {
    const headers = await scanMemories();
    const lines = headers
      .filter((h) => h.name && h.description)
      .map((h) => `- [${h.name}](${h.filename}) — ${h.description}`);
    const indexContent = lines.slice(0, MAX_INDEX_LINES).join("\n");
    await store.write(INDEX_FILE, indexContent);
  }

  return {
    scanMemories,

    /** Read a full memory file. */
    async readMemory(filename: string): Promise<MemoryFile | null> {
      const raw = await store.read(filename);
      if (raw === null) return null;
      try {
        const { data, content } = matter(raw);
        const type = data.type as string;
        if (!data.name || !VALID_TYPES.includes(type as MemoryType)) return null;
        return {
          filename,
          name: String(data.name),
          description: String(data.description ?? ""),
          type: type as MemoryType,
          content: content.trim(),
        };
      } catch {
        return null;
      }
    },

    /** Create or update a memory file + rebuild MEMORY.md index. */
    async saveMemory(file: MemoryFile): Promise<{ filename: string }> {
      const filename = ensureMdExtension(file.filename);
      const content = buildFileContent({ ...file, filename });
      await store.write(filename, content);
      await rebuildIndex();
      log.info("memory.saved", { filename, type: file.type });
      return { filename };
    },

    /** Delete a memory file + rebuild MEMORY.md index. */
    async deleteMemory(filename: string): Promise<void> {
      await store.delete(filename);
      await rebuildIndex();
      log.info("memory.deleted", { filename });
    },

    /** Read MEMORY.md index, truncated to caps. */
    async loadIndex(): Promise<string> {
      const raw = await store.read(INDEX_FILE, { maxLines: MAX_INDEX_LINES });
      if (raw === null) return "";
      let content = raw;
      const byteLength = Buffer.byteLength(content, "utf-8");
      if (byteLength > MAX_INDEX_BYTES) {
        const truncated = Buffer.from(content, "utf-8").subarray(0, MAX_INDEX_BYTES).toString("utf-8");
        const lastNewline = truncated.lastIndexOf("\n");
        content = lastNewline > 0 ? truncated.slice(0, lastNewline) : truncated;
      }
      return content;
    },

    /** Rebuild MEMORY.md from all scanned headers. */
    rebuildIndex,

    /** Format memory manifest for prompt injection or LLM selection. `(date)` is a freshness
     *  signal for the selector — headers arrive newest-first, the date makes recency explicit. */
    formatManifest(headers: MemoryHeader[]): string {
      return headers
        .map((h) => `- [${h.type}] ${h.filename} (${new Date(h.mtimeMs).toISOString().slice(0, 10)}): ${h.description}`)
        .join("\n");
    },
  };
}

export type MemoryService = ReturnType<typeof createMemoryService>;

/**
 * App-facing factory —— 给定 userId 直接拿到 `MemoryService`,内部自行打开该 user 的
 * 记忆 store(默认 fs)。调用方(执行路径 / 后台任务)只跟 `MemoryService` 打交道,
 * `MemoryStore` 后端细节不外泄。换后端(R2/DB)只改 `openUserMemoryStore`。
 */
export function createUserMemoryService(deps: { userId: string; log?: Logger }): MemoryService {
  return createMemoryService({ store: openUserMemoryStore({ userId: deps.userId }), log: deps.log });
}
