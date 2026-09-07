/**
 * MemoryStore —— 记忆的**存储后端 port**(可换实现:fs / R2 / DB)。
 *
 * 为什么单独抽这一层:`MemoryService` 是记忆**逻辑**(frontmatter / MEMORY.md 索引 /
 * 类型校验 / manifest),它只需要 4 个存储原语 —— list / read / write / delete。逻辑层
 * 只依赖这个窄 port,不关心记忆到底落在本地文件、对象存储还是数据库。
 *
 * 与 compaction 的 offload 写侧同款思路(逻辑依赖窄 `CompactionStorage` port,不关心落在沙箱/DB/R2):
 * 逻辑依赖窄 port,后端可换。
 *
 * **默认实现是 `createFsMemoryStore`** —— 直接用 Node fs 读写某 user 的记忆目录。记忆是
 * 一组扁平 markdown 文件,不需要完整执行沙箱(shell / code-run / grep / path-jail);从前
 * 借用 `ISandbox` 只是顺手复用它的文件原语,代价是每次都要 new 一个和任务沙箱并存的"第二个
 * 沙箱"来指向一个不同目录 —— 纯属抽象层级用错。fs 实现去掉了这层。
 *
 * 记忆是 **per-user、跨任务持久** 的(`getMemoryWorkspace(userId)`),与 **per-task 临时**
 * 的任务沙箱生命周期根本不同,故不能共用任务沙箱的根;将来上远端沙箱(E2B/Daytona)时,
 * per-user 记忆也不该塞进 per-task 的临时容器,而是走 `createR2MemoryStore` /
 * `createDbMemoryStore`(满足同一 port 即插即换)。
 */

import fsp from "fs/promises";
import path from "path";

import { getMemoryDir } from "@aibuddy/sandbox";

/** 一条记忆文件的轻量条目(列目录用,只带排序/筛选所需字段)。 */
export interface MemoryStoreEntry {
  /** 相对文件名,如 "user_role.md"。 */
  filename: string;
  /** 文件字节数;管理列表直接显示,免逐条读体。 */
  size: number;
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
 * 默认实现 —— 直接在某 user 的记忆目录上用 Node fs 读写。目录按需(首次 write 时)递归创建,
 * list / read 容忍目录尚不存在。无沙箱、无 shell:`delete` 走原生 `fs.unlink`,不再 shell out
 * `rm` / `del`。
 */
export function createFsMemoryStore({ dir }: { dir: string }): MemoryStore {
  const resolve = (filename: string) => path.join(dir, filename);

  return {
    async list(): Promise<MemoryStoreEntry[]> {
      let names: string[];
      try {
        names = await fsp.readdir(dir);
      } catch {
        return []; // 目录还不存在
      }
      const entries: MemoryStoreEntry[] = [];
      await Promise.all(
        names
          .filter((n) => n.endsWith(".md"))
          .map(async (filename) => {
            try {
              const stat = await fsp.stat(resolve(filename));
              if (stat.isFile()) entries.push({ filename, size: stat.size, mtimeMs: stat.mtimeMs });
            } catch {
              /* skip inaccessible */
            }
          }),
      );
      return entries;
    },

    async read(filename, options): Promise<string | null> {
      try {
        const content = await fsp.readFile(resolve(filename), "utf8");
        if (options?.maxLines != null) return content.split("\n").slice(0, options.maxLines).join("\n");
        return content;
      } catch {
        return null;
      }
    },

    async write(filename, content): Promise<void> {
      await fsp.mkdir(dir, { recursive: true });
      await fsp.writeFile(resolve(filename), content, "utf8");
    },

    async delete(filename): Promise<void> {
      try {
        await fsp.unlink(resolve(filename));
      } catch {
        // 文件可能不存在 —— 忽略
      }
    },
  };
}

/**
 * 打开某 user 的记忆 store —— 收敛"记忆目录 → MemoryStore"这段构造,task / chat 执行路径与
 * memory-worker 后台任务共用同一入口。返回抽象 `MemoryStore`(默认 fs 实现),换后端只改这里。
 */
export function openUserMemoryStore({ userId }: { userId: string }): MemoryStore {
  return createFsMemoryStore({ dir: getMemoryDir(userId) });
}
