/**
 * Tier C1 资源去重测试 —— `onToolCallFinish` 入口的 supersession 段。
 *
 * 关键不变量:
 *   1. 同 resourceKey 的旧 entry 在新 entry 完成时被替换为 SUPERSEDED placeholder
 *   2. 不同 key 不互相影响
 *   3. resourceKey 返回 null(或 deps.resourceKeyOf 未注入)→ 整个 Tier C1 跳过
 *   4. 已是 placeholder 的 entry 不会被再次替换(幂等)
 *   5. 链式 supersession:多次同 key 调用,只有最新一次是 raw,其余全 placeholder
 *   6. input 在 placeholder 中保留 —— LLM 仍能看到曾经查过什么资源
 */

import type { OnToolCallFinishEvent } from "ai";
import { describe, expect, it } from "vitest";

import { SUPERSEDED_TOOL_OUTPUT } from "../config";
import { createOnToolCallFinish } from "../tool-precompact";
import type { CompactionDeps } from "../types";

// ============================================================================
// Test helpers
// ============================================================================

function createDeps(resourceKeyOf?: CompactionDeps["resourceKeyOf"]): CompactionDeps {
  return {
    taskId: "test-task",
    storage: { read: async () => null, write: async () => {} },
    createModel: () => {
      throw new Error("should not be called");
    },
    contextWindow: 100_000,
    compactionModelId: "test-model",
    logger: {
      debug() {},
      info() {},
      warn() {},
      error() {},
      child() {
        return this;
      },
    },
    resourceKeyOf,
  };
}

/** Build a fake OnToolCallFinishEvent — 只用到 supersession 关心的字段。 */
function makeEvent(
  toolCallId: string,
  toolName: string,
  input: Record<string, unknown>,
  output: Record<string, unknown> = { ok: true },
): OnToolCallFinishEvent {
  return {
    toolCall: { toolCallId, toolName, input },
    output,
    success: true,
    abortSignal: undefined,
  } as unknown as OnToolCallFinishEvent;
}

/** Seed toolMap with a "raw-looking" tool part (already-stored from prior step). */
function seedRaw(
  toolMap: Map<string, unknown>,
  toolCallId: string,
  toolName: string,
  input: Record<string, unknown>,
  output: Record<string, unknown> = { content: "x".repeat(100) },
): void {
  toolMap.set(toolCallId, {
    type: `tool-${toolName}`,
    toolCallId,
    state: "output-available",
    input,
    output,
  });
}

/** Build a resourceKeyOf that maps `read_file({ path })` → `file:${path}`,其它都返回 null。 */
function readFileKeyOf(): NonNullable<CompactionDeps["resourceKeyOf"]> {
  return (toolName, input) => {
    if (toolName !== "read_file") return null;
    const { path } = input as { path?: string };
    return path ? `file:${path}` : null;
  };
}

// ============================================================================
// Tests
// ============================================================================

describe("Tier C1 —— resource supersession in onToolCallFinish", () => {
  it("same resourceKey: older entry replaced with SUPERSEDED placeholder", async () => {
    const deps = createDeps(readFileKeyOf());
    const toolMap = new Map<string, unknown>();
    seedRaw(toolMap, "old", "read_file", { path: "/a.ts" });

    const handler = createOnToolCallFinish(deps, toolMap);
    await handler(makeEvent("new", "read_file", { path: "/a.ts" }));

    const oldEntry = toolMap.get("old") as { output: unknown; input: unknown };
    expect(oldEntry.output).toEqual(SUPERSEDED_TOOL_OUTPUT);
    // 保留原 input(LLM 仍能看到曾经查过什么资源)
    expect(oldEntry.input).toEqual({ path: "/a.ts" });
  });

  it("different resourceKey: no entry touched", async () => {
    const deps = createDeps(readFileKeyOf());
    const toolMap = new Map<string, unknown>();
    seedRaw(toolMap, "old", "read_file", { path: "/a.ts" });
    const originalOld = toolMap.get("old");

    const handler = createOnToolCallFinish(deps, toolMap);
    await handler(makeEvent("new", "read_file", { path: "/b.ts" }));

    expect(toolMap.get("old")).toBe(originalOld); // 引用相等,未被替换
  });

  it("resourceKey returns null → Tier C1 skipped", async () => {
    // grep / shell 等不参与 C1 的工具:resourceKeyOf 返回 null
    const deps = createDeps(() => null);
    const toolMap = new Map<string, unknown>();
    seedRaw(toolMap, "old", "shell", { cmd: "ls" });
    const originalOld = toolMap.get("old");

    const handler = createOnToolCallFinish(deps, toolMap);
    await handler(makeEvent("new", "shell", { cmd: "ls" }));

    expect(toolMap.get("old")).toBe(originalOld);
  });

  it("resourceKeyOf not injected → Tier C1 skipped entirely", async () => {
    const deps = createDeps(undefined); // 注入缺失(纯单测场景)
    const toolMap = new Map<string, unknown>();
    seedRaw(toolMap, "old", "read_file", { path: "/a.ts" });
    const originalOld = toolMap.get("old");

    const handler = createOnToolCallFinish(deps, toolMap);
    await handler(makeEvent("new", "read_file", { path: "/a.ts" }));

    expect(toolMap.get("old")).toBe(originalOld);
  });

  it("already-superseded entry skipped (idempotent)", async () => {
    const deps = createDeps(readFileKeyOf());
    const toolMap = new Map<string, unknown>();
    // 模拟之前已经 superseded 过的 entry
    toolMap.set("old", {
      type: "tool-read_file",
      toolCallId: "old",
      state: "output-available",
      input: { path: "/a.ts" },
      output: SUPERSEDED_TOOL_OUTPUT,
    });

    const handler = createOnToolCallFinish(deps, toolMap);
    await handler(makeEvent("new", "read_file", { path: "/a.ts" }));

    const oldEntry = toolMap.get("old") as { output: unknown };
    expect(oldEntry.output).toEqual(SUPERSEDED_TOOL_OUTPUT); // 仍是同一 placeholder,不重复"再 supersede"
  });

  it("chained supersession: each new call placeholders all older entries with same key", async () => {
    const deps = createDeps(readFileKeyOf());
    const toolMap = new Map<string, unknown>();
    seedRaw(toolMap, "r1", "read_file", { path: "/a.ts" });
    seedRaw(toolMap, "r2", "read_file", { path: "/a.ts" });

    const handler = createOnToolCallFinish(deps, toolMap);
    await handler(makeEvent("r3", "read_file", { path: "/a.ts" }));

    expect((toolMap.get("r1") as { output: unknown }).output).toEqual(SUPERSEDED_TOOL_OUTPUT);
    expect((toolMap.get("r2") as { output: unknown }).output).toEqual(SUPERSEDED_TOOL_OUTPUT);
  });

  it("does not touch entries belonging to other tools (resourceKey scope per tool)", async () => {
    const deps = createDeps(readFileKeyOf());
    const toolMap = new Map<string, unknown>();
    // ls/grep/shell 都 seed,但它们的 resourceKeyOf 返回 null → 不参与 C1
    seedRaw(toolMap, "ls1", "ls", { path: "/" });
    seedRaw(toolMap, "g1", "grep", { pattern: "foo" });
    seedRaw(toolMap, "rf1", "read_file", { path: "/a.ts" });

    const handler = createOnToolCallFinish(deps, toolMap);
    await handler(makeEvent("rf2", "read_file", { path: "/a.ts" }));

    // 只有 rf1 被替换;ls1 / g1 不动
    expect((toolMap.get("rf1") as { output: unknown }).output).toEqual(SUPERSEDED_TOOL_OUTPUT);
    expect((toolMap.get("ls1") as { output: unknown }).output).toEqual({ content: "x".repeat(100) });
    expect((toolMap.get("g1") as { output: unknown }).output).toEqual({ content: "x".repeat(100) });
  });

  it("non tool-* type prefix (e.g. dynamic-tool) skipped", async () => {
    const deps = createDeps(readFileKeyOf());
    const toolMap = new Map<string, unknown>();
    // dynamic-tool 拿不到 toolName,C1 自然跳过
    toolMap.set("dyn", {
      type: "dynamic-tool",
      toolCallId: "dyn",
      state: "output-available",
      input: { path: "/a.ts" }, // 即使 input 形似 read_file 也不参与
      output: { content: "irrelevant" },
    });

    const handler = createOnToolCallFinish(deps, toolMap);
    await handler(makeEvent("new", "read_file", { path: "/a.ts" }));

    const dyn = toolMap.get("dyn") as { output: unknown };
    expect(dyn.output).toEqual({ content: "irrelevant" }); // 完全不动
  });

  it("HITL resume: superseded placeholder serialized in inProgressRound survives", async () => {
    // 模拟从 inProgressRound.toolCompactions 反序列化的 toolMap
    const deps = createDeps(readFileKeyOf());
    const toolMap = new Map<string, unknown>([
      [
        "r1",
        {
          type: "tool-read_file",
          toolCallId: "r1",
          state: "output-available",
          input: { path: "/a.ts" },
          output: SUPERSEDED_TOOL_OUTPUT,
        },
      ],
      [
        "r2",
        {
          type: "tool-read_file",
          toolCallId: "r2",
          state: "output-available",
          input: { path: "/a.ts" },
          output: { content: "raw" }, // r2 是 raw
        },
      ],
    ]);

    // resume 后新一次同 path 调用
    const handler = createOnToolCallFinish(deps, toolMap);
    await handler(makeEvent("r3", "read_file", { path: "/a.ts" }));

    // r1 仍 placeholder,r2 被新 r3 supersession → placeholder
    expect((toolMap.get("r1") as { output: unknown }).output).toEqual(SUPERSEDED_TOOL_OUTPUT);
    expect((toolMap.get("r2") as { output: unknown }).output).toEqual(SUPERSEDED_TOOL_OUTPUT);
  });
});
