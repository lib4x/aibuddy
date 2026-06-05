/**
 * Unit tests for `ToolDataStore` —— 工具 raw I/O 持久化抽象的默认沙箱实现。
 *
 * 验证不变量:
 *   1. write 返回的 ref 形如 `compacted_outputs/{taskId}/{toolCallId}.json`
 *   2. read 通过 toolCallId 拿回 write 写入的内容
 *   3. write 失败时 logger.warn 触发 + 返回 null
 *   4. read 失败时 logger.warn 触发 + 返回 null
 */

import { describe, expect, it } from "vitest";

import { OFFLOAD_DIR_TOOL } from "../config";
import { createSandboxToolDataStore } from "../tool/tool-data-store";
import type { CompactionStorage } from "../types";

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

function createCapturingLogger() {
  const warnings: Array<{ msg: string; meta?: Record<string, unknown> }> = [];
  return {
    logger: {
      debug() {},
      info() {},
      warn(msg: string, meta?: Record<string, unknown>) {
        warnings.push({ msg, meta });
      },
      error() {},
      child() {
        return this;
      },
    },
    warnings,
  };
}

describe("createSandboxToolDataStore", () => {
  it("write returns retrieval ref shaped as `{OFFLOAD_DIR_TOOL}/{taskId}/{toolCallId}.json`", async () => {
    const { storage } = createMemoryStorage();
    const { logger } = createCapturingLogger();
    const store = createSandboxToolDataStore({ storage, taskId: "t-abc", logger });

    const ref = await store.write("tc_123", '{"hello":"world"}');

    expect(ref).toBe(`${OFFLOAD_DIR_TOOL}/t-abc/tc_123.json`);
  });

  it("write + read round-trip preserves content", async () => {
    const { storage } = createMemoryStorage();
    const { logger } = createCapturingLogger();
    const store = createSandboxToolDataStore({ storage, taskId: "t-abc", logger });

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
    const { logger, warnings } = createCapturingLogger();
    const store = createSandboxToolDataStore({ storage, taskId: "t-abc", logger });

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
    const { logger, warnings } = createCapturingLogger();
    const store = createSandboxToolDataStore({ storage, taskId: "t-abc", logger });

    const got = await store.read("tc_missing");

    expect(got).toBeNull();
    expect(warnings.length).toBeGreaterThan(0);
    expect(warnings[0].msg).toBe("tool_data_store.read_failed");
  });

  it("read of non-existent toolCallId returns null (storage returns null)", async () => {
    const { storage } = createMemoryStorage();
    const { logger } = createCapturingLogger();
    const store = createSandboxToolDataStore({ storage, taskId: "t-abc", logger });

    const got = await store.read("tc_never_written");
    expect(got).toBeNull();
  });

  it("isolation: different taskIds get different paths", async () => {
    const { storage, data } = createMemoryStorage();
    const { logger } = createCapturingLogger();
    const storeA = createSandboxToolDataStore({ storage, taskId: "task-a", logger });
    const storeB = createSandboxToolDataStore({ storage, taskId: "task-b", logger });

    await storeA.write("tc_x", "A-content");
    await storeB.write("tc_x", "B-content");

    // 两个 task 同 toolCallId 不互相覆盖(path 里有 taskId)
    expect(data.size).toBe(2);
    expect(await storeA.read("tc_x")).toBe("A-content");
    expect(await storeB.read("tc_x")).toBe("B-content");
  });
});
