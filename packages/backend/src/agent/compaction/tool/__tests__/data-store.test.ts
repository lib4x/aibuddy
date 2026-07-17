/**
 * Unit tests for `ToolDataStore` —— 工具 raw I/O 持久化抽象的默认沙箱实现。
 *
 * 验证不变量:
 *   1. write 返回的 ref 形如 `compacted_outputs/{taskId}/{toolCallId}.json`
 *   2. read 通过 toolCallId 拿回 write 写入的内容
 *   3. write 失败时 logger.warn 触发 + 返回 null
 *   4. read 失败时 logger.warn 触发 + 返回 null
 */

import { afterEach, describe, expect, it } from "vitest";

import { noopLogger, setLogger, type Logger } from "../../../../logger";
import type { CompactionStorage } from "../../types";
import { createSandboxToolDataStore, OFFLOAD_DIR_TOOL } from "../tool-data-store";

function createMemoryStorage(): {
  storage: CompactionStorage;
  data: Map<string, string>;
} {
  const data = new Map<string, string>();
  const storage: CompactionStorage = {
    async read(path) {
      return data.get(path) ?? null;
    },
    async write(path, content) {
      data.set(path, content);
    },
  };
  return { storage, data };
}

// The store self-acquires its logger via the ambient `getLogger`; to assert on its
// warn output we install a capturing logger as the process-wide ambient for the test.
// `child()` returns itself so `getLogger("tool-data-store")` → `ambient.child(...)`
// still routes into the same `warnings` sink.
function installCapturingLogger(): { warnings: Array<{ msg: string; meta?: Record<string, unknown> }> } {
  const warnings: Array<{ msg: string; meta?: Record<string, unknown> }> = [];
  const logger: Logger = {
    debug() {},
    info() {},
    warn(event: string, data?: Record<string, unknown>) {
      warnings.push({ msg: event, meta: data });
    },
    error() {},
    child() {
      return logger;
    },
  };
  setLogger(logger);
  return { warnings };
}

describe("createSandboxToolDataStore", () => {
  afterEach(() => setLogger(noopLogger));

  it("write returns retrieval ref shaped as `{OFFLOAD_DIR_TOOL}/{taskId}/{toolCallId}.json`", async () => {
    const { storage } = createMemoryStorage();
    const store = createSandboxToolDataStore({ storage, taskId: "t-abc" });

    const ref = await store.write("tc_123", '{"hello":"world"}');

    expect(ref).toBe(`${OFFLOAD_DIR_TOOL}/t-abc/tc_123.json`);
  });

  it("write + read round-trip preserves content", async () => {
    const { storage } = createMemoryStorage();
    const store = createSandboxToolDataStore({ storage, taskId: "t-abc" });

    const payload = JSON.stringify({ input: { path: "/a.ts" }, output: "x".repeat(100) });
    await store.write("tc_456", payload);

    const got = await store.read("tc_456");
    expect(got).toBe(payload);
  });

  it("write failure → returns null + logger.warn fired", async () => {
    const storage: CompactionStorage = {
      async read() {
        return null;
      },
      async write() {
        throw new Error("disk full");
      },
    };
    const { warnings } = installCapturingLogger();
    const store = createSandboxToolDataStore({ storage, taskId: "t-abc" });

    const ref = await store.write("tc_fail", "data");

    expect(ref).toBeNull();
    expect(warnings.length).toBeGreaterThan(0);
    expect(warnings[0].msg).toBe("tool_data_store.write_failed");
  });

  it("read failure → returns null + logger.warn fired", async () => {
    const storage: CompactionStorage = {
      async read() {
        throw new Error("io error");
      },
      async write() {},
    };
    const { warnings } = installCapturingLogger();
    const store = createSandboxToolDataStore({ storage, taskId: "t-abc" });

    const got = await store.read("tc_missing");

    expect(got).toBeNull();
    expect(warnings.length).toBeGreaterThan(0);
    expect(warnings[0].msg).toBe("tool_data_store.read_failed");
  });

  it("read of non-existent toolCallId returns null (storage returns null)", async () => {
    const { storage } = createMemoryStorage();
    const store = createSandboxToolDataStore({ storage, taskId: "t-abc" });

    const got = await store.read("tc_never_written");
    expect(got).toBeNull();
  });

  it("isolation: different taskIds get different paths", async () => {
    const { storage, data } = createMemoryStorage();
    const storeA = createSandboxToolDataStore({ storage, taskId: "task-a" });
    const storeB = createSandboxToolDataStore({ storage, taskId: "task-b" });

    await storeA.write("tc_x", "A-content");
    await storeB.write("tc_x", "B-content");

    // 两个 task 同 toolCallId 不互相覆盖(path 里有 taskId)
    expect(data.size).toBe(2);
    expect(await storeA.read("tc_x")).toBe("A-content");
    expect(await storeB.read("tc_x")).toBe("B-content");
  });
});
