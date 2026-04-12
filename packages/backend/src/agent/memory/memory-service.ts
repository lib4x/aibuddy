/**
 * Memory Service — persistent cross-session memory for AI agents.
 *
 * Operates entirely through ISandbox interface (platform-agnostic).
 * Memory files are .md with YAML frontmatter, stored in a dedicated Memory Sandbox.
 */

import matter from "gray-matter";

import type { MemoryFile, MemoryHeader, MemoryType } from "@zapvol/common";

import type { ISandbox } from "../../infra/sandbox";
import { noopLogger, type Logger } from "../../logger";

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

export function createMemoryService(deps: { sandbox: ISandbox; log?: Logger }) {
  const { sandbox, log = noopLogger } = deps;

  return {
    /**
     * Scan all .md files (except MEMORY.md), parse frontmatter headers.
     * Returns sorted by mtime descending, capped at MAX_FILES.
     */
    async scanMemories(): Promise<MemoryHeader[]> {
      try {
        const globResult = await sandbox.glob({ pattern: "*.md" });
        const entries = globResult.matches.filter((m) => m.type === "file" && m.relativePath !== INDEX_FILE);

        const headers: MemoryHeader[] = [];

        for (const entry of entries.slice(0, MAX_FILES)) {
          try {
            const [result, info] = await Promise.all([
              sandbox.readFile({ path: entry.relativePath, limit: FRONTMATTER_MAX_LINES }),
              sandbox.getFileInfo(entry.relativePath),
            ]);
            const mtimeMs = info?.modifiedAt?.getTime() ?? Date.now();
            const header = parseHeader(entry.relativePath, result.content, mtimeMs);
            if (header) headers.push(header);
          } catch {
            // Skip unreadable files
          }
        }

        return headers.sort((a, b) => b.mtimeMs - a.mtimeMs);
      } catch {
        return [];
      }
    },

    /** Read a full memory file. */
    async readMemory(filename: string): Promise<MemoryFile | null> {
      try {
        const result = await sandbox.readFile({ path: filename });
        const { data, content } = matter(result.content);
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
      await sandbox.writeFile({ path: filename, content, createDirs: true });
      await this.rebuildIndex();
      log.info("memory.saved", { filename, type: file.type });
      return { filename };
    },

    /** Delete a memory file + rebuild MEMORY.md index. */
    async deleteMemory(filename: string): Promise<void> {
      try {
        const isWin = process.platform === "win32";
        const cmd = isWin ? `del /f "${filename}"` : `rm -f "${filename}"`;
        await sandbox.execute({ command: cmd });
      } catch {
        // File may not exist — ignore
      }
      await this.rebuildIndex();
      log.info("memory.deleted", { filename });
    },

    /** Read MEMORY.md index, truncated to caps. */
    async loadIndex(): Promise<string> {
      try {
        const result = await sandbox.readFile({ path: INDEX_FILE, limit: MAX_INDEX_LINES });
        let content = result.content;
        const byteLength = Buffer.byteLength(content, "utf-8");
        if (byteLength > MAX_INDEX_BYTES) {
          const truncated = Buffer.from(content, "utf-8").subarray(0, MAX_INDEX_BYTES).toString("utf-8");
          const lastNewline = truncated.lastIndexOf("\n");
          content = lastNewline > 0 ? truncated.slice(0, lastNewline) : truncated;
        }
        return content;
      } catch {
        return "";
      }
    },

    /** Rebuild MEMORY.md from all scanned headers. */
    async rebuildIndex(): Promise<void> {
      const headers = await this.scanMemories();
      const lines = headers
        .filter((h) => h.name && h.description)
        .map((h) => `- [${h.name}](${h.filename}) — ${h.description}`);
      const indexContent = lines.slice(0, MAX_INDEX_LINES).join("\n");
      await sandbox.writeFile({ path: INDEX_FILE, content: indexContent, createDirs: true });
    },

    /** Format memory manifest for prompt injection or LLM selection. */
    formatManifest(headers: MemoryHeader[]): string {
      return headers.map((h) => `- [${h.type}] ${h.filename}: ${h.description}`).join("\n");
    },
  };
}

export type MemoryServiceInstance = ReturnType<typeof createMemoryService>;
