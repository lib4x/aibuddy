/**
 * dedupe 资源去重测试 —— `onToolCallFinish` 入口的 supersession 段。
 *
 * 关键不变量:
 *   1. 同 resourceKey 的旧 entry 在新 entry 完成时被替换为 SUPERSEDED placeholder
 *   2. 不同 key 不互相影响
 *   3. resourceKey 返回 null(或 deps.resourceKeyOf 未注入)→ 整个 dedupe 跳过
 *   4. 已是 placeholder 的 entry 不会被再次替换(幂等)
 *   5. 链式 supersession:多次同 key 调用,只有最新一次是 raw,其余全 placeholder
 *   6. input 在 placeholder 中保留 —— LLM 仍能看到曾经查过什么资源
 */

import type { OnToolCallFinishEvent } from "ai";
import { describe, expect, it } from "vitest";

import { SUPERSEDED_PLACEHOLDER } from "../config";
import { createToolPrecompactHook } from "../tool/precompact";
import type { CompactionDeps } from "../types";

// ============================================================================
// Test helpers
// ============================================================================

function createDeps(resourceKeyOf?: CompactionDeps["resourceKeyOf"]): CompactionDeps {
  return {
    taskId: "test-task",
    storage: { read: async () => null, write: async () => {} },
    toolDataStore: {
      write: async (toolCallId) => `mock-store://${toolCallId}`,
      read: async () => null,
    },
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

/** 创建空 applied map 给 hook 的第三参(supersession dedupe 也扫 applied)。 */
function emptyApplied(): ReadonlyMap<string, unknown> {
  return new Map();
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

/** Seed toolCompactions with a "raw-looking" tool part (already-stored from prior step). */
function seedRaw(
  toolCompactions: Map<string, unknown>,
  toolCallId: string,
  toolName: string,
  input: Record<string, unknown>,
  output: Record<string, unknown> = { content: "x".repeat(100) },
): void {
  toolCompactions.set(toolCallId, {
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

describe("dedupe —— resource supersession in onToolCallFinish", () => {
  it("same resourceKey: older entry replaced with SUPERSEDED placeholder", async () => {
    const deps = createDeps(readFileKeyOf());
    const toolCompactions = new Map<string, unknown>();
    seedRaw(toolCompactions, "old", "read_file", { path: "/a.ts" });

    const handler = createToolPrecompactHook(deps, toolCompactions, emptyApplied());
    await handler(makeEvent("new", "read_file", { path: "/a.ts" }));

    const oldEntry = toolCompactions.get("old") as { output: unknown; input: unknown };
    expect(oldEntry.output).toMatchObject(SUPERSEDED_PLACEHOLDER);
    // 保留原 input(LLM 仍能看到曾经查过什么资源)
    expect(oldEntry.input).toEqual({ path: "/a.ts" });
  });

  it("different resourceKey: no entry touched", async () => {
    const deps = createDeps(readFileKeyOf());
    const toolCompactions = new Map<string, unknown>();
    seedRaw(toolCompactions, "old", "read_file", { path: "/a.ts" });
    const originalOld = toolCompactions.get("old");

    const handler = createToolPrecompactHook(deps, toolCompactions, emptyApplied());
    await handler(makeEvent("new", "read_file", { path: "/b.ts" }));

    expect(toolCompactions.get("old")).toBe(originalOld); // 引用相等,未被替换
  });

  it("resourceKey returns null → dedupe skipped", async () => {
    // grep / shell 等不参与 dedupe 的工具:resourceKeyOf 返回 null
    const deps = createDeps(() => null);
    const toolCompactions = new Map<string, unknown>();
    seedRaw(toolCompactions, "old", "shell", { cmd: "ls" });
    const originalOld = toolCompactions.get("old");

    const handler = createToolPrecompactHook(deps, toolCompactions, emptyApplied());
    await handler(makeEvent("new", "shell", { cmd: "ls" }));

    expect(toolCompactions.get("old")).toBe(originalOld);
  });

  it("resourceKeyOf not injected → dedupe skipped entirely", async () => {
    const deps = createDeps(undefined); // 注入缺失(纯单测场景)
    const toolCompactions = new Map<string, unknown>();
    seedRaw(toolCompactions, "old", "read_file", { path: "/a.ts" });
    const originalOld = toolCompactions.get("old");

    const handler = createToolPrecompactHook(deps, toolCompactions, emptyApplied());
    await handler(makeEvent("new", "read_file", { path: "/a.ts" }));

    expect(toolCompactions.get("old")).toBe(originalOld);
  });

  it("already-superseded entry skipped (idempotent)", async () => {
    const deps = createDeps(readFileKeyOf());
    const toolCompactions = new Map<string, unknown>();
    // 模拟之前已经 superseded 过的 entry
    toolCompactions.set("old", {
      type: "tool-read_file",
      toolCallId: "old",
      state: "output-available",
      input: { path: "/a.ts" },
      output: SUPERSEDED_PLACEHOLDER,
    });

    const handler = createToolPrecompactHook(deps, toolCompactions, emptyApplied());
    await handler(makeEvent("new", "read_file", { path: "/a.ts" }));

    const oldEntry = toolCompactions.get("old") as { output: unknown };
    expect(oldEntry.output).toMatchObject(SUPERSEDED_PLACEHOLDER); // 仍是同一 placeholder,不重复"再 supersede"
  });

  it("chained supersession: each new call placeholders all older entries with same key", async () => {
    const deps = createDeps(readFileKeyOf());
    const toolCompactions = new Map<string, unknown>();
    seedRaw(toolCompactions, "r1", "read_file", { path: "/a.ts" });
    seedRaw(toolCompactions, "r2", "read_file", { path: "/a.ts" });

    const handler = createToolPrecompactHook(deps, toolCompactions, emptyApplied());
    await handler(makeEvent("r3", "read_file", { path: "/a.ts" }));

    expect((toolCompactions.get("r1") as { output: unknown }).output).toMatchObject(SUPERSEDED_PLACEHOLDER);
    expect((toolCompactions.get("r2") as { output: unknown }).output).toMatchObject(SUPERSEDED_PLACEHOLDER);
  });

  it("does not touch entries belonging to other tools (resourceKey scope per tool)", async () => {
    const deps = createDeps(readFileKeyOf());
    const toolCompactions = new Map<string, unknown>();
    // ls/grep/shell 都 seed,但它们的 resourceKeyOf 返回 null → 不参与 dedupe
    seedRaw(toolCompactions, "ls1", "ls", { path: "/" });
    seedRaw(toolCompactions, "g1", "grep", { pattern: "foo" });
    seedRaw(toolCompactions, "rf1", "read_file", { path: "/a.ts" });

    const handler = createToolPrecompactHook(deps, toolCompactions, emptyApplied());
    await handler(makeEvent("rf2", "read_file", { path: "/a.ts" }));

    // 只有 rf1 被替换;ls1 / g1 不动
    expect((toolCompactions.get("rf1") as { output: unknown }).output).toMatchObject(SUPERSEDED_PLACEHOLDER);
    expect((toolCompactions.get("ls1") as { output: unknown }).output).toEqual({ content: "x".repeat(100) });
    expect((toolCompactions.get("g1") as { output: unknown }).output).toEqual({ content: "x".repeat(100) });
  });

  it("non tool-* type prefix (e.g. dynamic-tool) skipped", async () => {
    const deps = createDeps(readFileKeyOf());
    const toolCompactions = new Map<string, unknown>();
    // dynamic-tool 拿不到 toolName,dedupe 自然跳过
    toolCompactions.set("dyn", {
      type: "dynamic-tool",
      toolCallId: "dyn",
      state: "output-available",
      input: { path: "/a.ts" }, // 即使 input 形似 read_file 也不参与
      output: { content: "irrelevant" },
    });

    const handler = createToolPrecompactHook(deps, toolCompactions, emptyApplied());
    await handler(makeEvent("new", "read_file", { path: "/a.ts" }));

    const dyn = toolCompactions.get("dyn") as { output: unknown };
    expect(dyn.output).toEqual({ content: "irrelevant" }); // 完全不动
  });

  it("Stream resume: superseded placeholder serialized in inFlightTurn survives", async () => {
    // 模拟从 inFlightTurn.toolCompactions 反序列化的 toolCompactions
    const deps = createDeps(readFileKeyOf());
    const toolCompactions = new Map<string, unknown>([
      [
        "r1",
        {
          type: "tool-read_file",
          toolCallId: "r1",
          state: "output-available",
          input: { path: "/a.ts" },
          output: SUPERSEDED_PLACEHOLDER,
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
    const handler = createToolPrecompactHook(deps, toolCompactions, emptyApplied());
    await handler(makeEvent("r3", "read_file", { path: "/a.ts" }));

    // r1 仍 placeholder,r2 被新 r3 supersession → placeholder
    expect((toolCompactions.get("r1") as { output: unknown }).output).toMatchObject(SUPERSEDED_PLACEHOLDER);
    expect((toolCompactions.get("r2") as { output: unknown }).output).toMatchObject(SUPERSEDED_PLACEHOLDER);
  });
});
