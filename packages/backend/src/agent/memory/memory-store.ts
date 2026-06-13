/**
 * MemoryStore —— 记忆的**存储后端 port**(可换实现:Sandbox / R2 / DB)。
 *
 * 为什么单独抽这一层:`MemoryService` 是记忆**逻辑**(frontmatter / MEMORY.md 索引 /
 * 类型校验 / manifest),它只需要 4 个存储原语 —— list / read / write / delete。早先
 * 它直接吃整个 `ISandbox`(带 shell execute / glob / runCode),并用 `execute("rm -f")`
 * 删文件,把记忆逻辑绑死在"带 shell 的文件系统 sandbox"上 —— R2 / DB 没法满足那个面。
 *
 * 现在 `MemoryService` 只依赖这个窄 port;`createSandboxMemoryStore` 是默认实现(包
 * 现有 sandbox 行为,shell 删除收敛到这里成为后端实现细节);将来 `createR2MemoryStore`
 * /`createDbMemoryStore` 满足同 port 即插即换,delete 在那些后端是一等公民。
 *
 * 与 compaction 的 `data-store.ts`(ToolDataStore)同款:逻辑依赖窄 port,后端可换。
 */

import type { ISandbox } from "../../infra/sandbox";

/** 一条记忆文件的轻量条目(列目录用,只带排序/筛选所需字段)。 */
export interface MemoryStoreEntry {
  /** 相对文件名,如 "user_role.md"。 */
  filename: string;
  /** 最后修改时间(ms);用于按新鲜度排序。 */
  mtimeMs: number;
}

/**
 * 记忆存储后端 —— 一个 user 的记忆命名空间内的扁平 KV(文件名 → markdown 文本)。
 * 实现负责作用域隔离(谁的记忆),`MemoryService` 不关心后端是文件系统还是对象存储。
 */
export interface MemoryStore {
  /** 列出命名空间内全部记忆文件(含 mtime);caller 负责过滤索引文件 + 排序。 */
  list(): Promise<MemoryStoreEntry[]>;
  /** 读取文件内容;不存在返回 null。`maxLines` 用于只扫 frontmatter 时限行。 */
  read(filename: string, options?: { maxLines?: number }): Promise<string | null>;
  /** 创建或覆盖文件。 */
  write(filename: string, content: string): Promise<void>;
  /** 删除文件;不存在则 no-op。 */
  delete(filename: string): Promise<void>;
}

/**
 * 默认实现 —— 把已 scope 到某 user 记忆目录的 `ISandbox`(`getMemoryWorkspace(userId)`)
 * 包成 MemoryStore。sandbox 本身没有 delete 原语,故 delete 仍走 shell —— 但这是 sandbox
 * 后端的实现细节,被收敛在这里,不再泄漏到记忆逻辑;其它后端(R2/DB)各自原生删除。
 */
export function createSandboxMemoryStore(sandbox: ISandbox): MemoryStore {
  return {
    async list(): Promise<MemoryStoreEntry[]> {
      try {
        const result = await sandbox.glob({ pattern: "*.md" });
        const entries: MemoryStoreEntry[] = [];
        await Promise.all(
          result.matches
            .filter((m) => m.type === "file")
            .map(async (m) => {
              const info = await sandbox.getFileInfo(m.relativePath).catch(() => null);
              entries.push({ filename: m.relativePath, mtimeMs: info?.modifiedAt?.getTime() ?? Date.now() });
            }),
        );
        return entries;
      } catch {
        return [];
      }
    },

    async read(filename, options): Promise<string | null> {
      try {
        const result = await sandbox.readFile({ path: filename, limit: options?.maxLines });
        return result.content;
      } catch {
        return null;
      }
    },

    async write(filename, content): Promise<void> {
      await sandbox.writeFile({ path: filename, content, createDirs: true });
    },

    async delete(filename): Promise<void> {
      try {
        const isWin = process.platform === "win32";
        const cmd = isWin ? `del /f "${filename}"` : `rm -f "${filename}"`;
        await sandbox.execute({ command: cmd });
      } catch {
        // 文件可能不存在 —— 忽略
      }
    },
  };
}
