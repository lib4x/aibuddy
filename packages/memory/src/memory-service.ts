/**
 * Memory Service — AI agent 跨会话持久记忆的**逻辑层**。
 *
 * 负责记忆领域逻辑:.md + YAML frontmatter 解析、MEMORY.md 索引、类型校验、manifest、
 * 各种 cap。存储经 `MemoryStore` port(list/read/write/delete)—— 后端可为 fs /
 * R2 / DB,本层与之无关。作用域(谁的记忆)由 store 实现负责。
 */

import matter from "gray-matter";

import type { MemoryFile, MemoryHeader, MemorySource, MemoryType } from "@aibuddy/common";
import { AppError } from "@aibuddy/errors";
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

/** Provenance is injected, never model-authored — legacy files (no `source`) read as `manual`. */
function normalizeSource(value: unknown): MemorySource {
  return value === "auto" ? "auto" : "manual";
}

/** Recall telemetry — service-managed frontmatter, never authored by callers/model. */
interface RecallMeta {
  recallCount: number;
  lastRecalledAt: number | null;
}

const ZERO_RECALL: RecallMeta = { recallCount: 0, lastRecalledAt: null };

function parseRecallMeta(data: Record<string, unknown>): RecallMeta {
  const count = typeof data.recallCount === "number" ? data.recallCount : 0;
  const last = typeof data.lastRecalledAt === "number" ? data.lastRecalledAt : null;
  return { recallCount: count > 0 ? count : 0, lastRecalledAt: last };
}

function buildFileContent(file: MemoryFile, meta: RecallMeta): string {
  return [
    "---",
    `name: ${file.name}`,
    `description: ${file.description}`,
    `type: ${file.type}`,
    `source: ${file.source}`,
    `recallCount: ${meta.recallCount}`,
    `lastRecalledAt: ${meta.lastRecalledAt ?? "null"}`,
    "---",
    "",
    file.content,
  ].join("\n");
}

function parseHeader(filename: string, raw: string, size: number, mtimeMs: number): MemoryHeader | null {
  try {
    const { data } = matter(raw);
    const type = data.type as string;
    if (!data.name || !data.description || !VALID_TYPES.includes(type as MemoryType)) return null;
    const meta = parseRecallMeta(data);
    return {
      filename,
      name: String(data.name),
      description: String(data.description),
      type: type as MemoryType,
      source: normalizeSource(data.source),
      recallCount: meta.recallCount,
      lastRecalledAt: meta.lastRecalledAt,
      size,
      mtimeMs,
    };
  } catch {
    return null;
  }
}

export function createMemoryService(deps: { store: MemoryStore; log?: Logger }) {
  const { store, log = noopLogger } = deps;

  /**
   * 列出全部记忆文件(除 MEMORY.md),解析 frontmatter header。按 mtime 倒序,cap 在 MAX_FILES。
   * 淘汰即"落在 mtime 窗口外"—— `recordRecall` 会重写被召回的文件(mtime 刷新),所以被用到的
   * 记忆自动留在窗口内,从不被召回的旧记忆先出局:淘汰按"活跃度(编辑或召回)"而非纯年龄。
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
        const header = parseHeader(entry.filename, raw, entry.size, entry.mtimeMs);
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

  /** Read a memory's authored fields + its recall telemetry; null if missing or unparseable. */
  async function readRaw(filename: string): Promise<{ file: MemoryFile; meta: RecallMeta } | null> {
    const raw = await store.read(filename);
    if (raw === null) return null;
    try {
      const { data, content } = matter(raw);
      const type = data.type as string;
      if (!data.name || !VALID_TYPES.includes(type as MemoryType)) return null;
      return {
        file: {
          filename,
          name: String(data.name),
          description: String(data.description ?? ""),
          type: type as MemoryType,
          source: normalizeSource(data.source),
          content: content.trim(),
        },
        meta: parseRecallMeta(data),
      };
    } catch {
      return null;
    }
  }

  /** Read a full memory file; null if missing or unparseable. */
  async function readMemory(filename: string): Promise<MemoryFile | null> {
    return (await readRaw(filename))?.file ?? null;
  }

  /** Upsert a memory file + rebuild the index. Shared write path for save/create. */
  async function writeMemory(file: MemoryFile, meta: RecallMeta): Promise<{ filename: string }> {
    const filename = ensureMdExtension(file.filename);
    await store.write(filename, buildFileContent({ ...file, filename }, meta));
    await rebuildIndex();
    log.info("memory.saved", { filename, type: file.type, source: file.source });
    return { filename };
  }

  return {
    scanMemories,

    readMemory,

    /**
     * Create or overwrite a memory file + rebuild MEMORY.md index. Upsert — used by
     * background extraction and context inheritance, where re-saving the same filename
     * (same `source`) is expected. Recall telemetry is preserved across the overwrite;
     * a brand-new file starts at zero. The agent's create-only affordance is `createMemory`.
     */
    async saveMemory(file: MemoryFile): Promise<{ filename: string }> {
      const existing = await readRaw(ensureMdExtension(file.filename));
      return writeMemory(file, existing?.meta ?? ZERO_RECALL);
    },

    /**
     * Create a NEW memory — throws if the filename already exists. This is the agent's
     * `memory_save`: keeping it create-only means an existing memory can only be changed
     * through `updateMemory` (which preserves `source`), so provenance never silently flips.
     */
    async createMemory(file: MemoryFile): Promise<{ filename: string }> {
      const filename = ensureMdExtension(file.filename);
      if (await readRaw(filename)) {
        throw AppError.conflict(`Memory "${filename}" already exists — use memory_update to revise it`);
      }
      return writeMemory({ ...file, filename }, ZERO_RECALL);
    },

    /**
     * Replace an existing memory's editable fields (name/description/type/content),
     * preserving its original `source` provenance AND recall telemetry. Throws if the file
     * doesn't exist — the `memory_update` tool requires an existing target (create goes through save).
     */
    async updateMemory(
      filename: string,
      patch: Pick<MemoryFile, "name" | "description" | "type" | "content">,
    ): Promise<{ filename: string }> {
      const target = ensureMdExtension(filename);
      const existing = await readRaw(target);
      if (!existing) throw AppError.notFound(`Memory "${target}" does not exist`);
      const content = buildFileContent({ ...patch, filename: target, source: existing.file.source }, existing.meta);
      await store.write(target, content);
      await rebuildIndex();
      log.info("memory.updated", { filename: target, type: patch.type });
      return { filename: target };
    },

    /**
     * Mark memories as recalled: bump the hit count + stamp `lastRecalledAt`. Rewriting the
     * file also bumps its mtime, refreshing recency so a still-useful memory resists the
     * size-cap eviction a never-recalled one falls to. No index rebuild (telemetry isn't in
     * MEMORY.md). Best-effort and fire-and-forget from the recall path — a failed touch is non-fatal.
     */
    async recordRecall(filenames: string[]): Promise<void> {
      await Promise.all(
        filenames.map(async (filename) => {
          const existing = await readRaw(ensureMdExtension(filename));
          if (!existing) return;
          const meta: RecallMeta = { recallCount: existing.meta.recallCount + 1, lastRecalledAt: Date.now() };
          await store.write(ensureMdExtension(filename), buildFileContent(existing.file, meta));
        }),
      );
    },

    /** Delete a memory file + rebuild MEMORY.md index. */
    async deleteMemory(filename: string): Promise<void> {
      await store.delete(ensureMdExtension(filename));
      await rebuildIndex();
      log.info("memory.deleted", { filename });
    },

    /** Delete every memory file + reset the MEMORY.md index. */
    async clearAll(): Promise<{ deleted: number }> {
      const entries = (await store.list()).filter((e) => e.filename !== INDEX_FILE);
      await Promise.all(entries.map((e) => store.delete(e.filename)));
      await rebuildIndex();
      log.info("memory.cleared", { deleted: entries.length });
      return { deleted: entries.length };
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
