import type { SystemModelMessage } from "ai";
import { afterEach, describe, expect, it, vi } from "vitest";

import { TOOL_NAME_MEMORY } from "@aibuddy/common";
import type { ToolBuildDeps } from "@aibuddy/tool";

import type { RuntimeContext } from "../context";
import { instructionsBuilder } from "../instructions-builder";
import { toolRegistry } from "../tools";

// build() 把 system prompt 切成「静态前缀块(cached ①) + 动态尾块(memory + env,uncached)」。这些测试钉住那条
// 边界:env / memory 落在断点之后、绝不进缓存前缀,且 system 侧只吃 1 个断点(护 ①②③④ 的零余量 4-cap)。

/** Ephemeral anthropic cacheControl on a system message? */
function cached(msg: SystemModelMessage): boolean {
  const po = msg.providerOptions as { anthropic?: { cacheControl?: { type?: string } } } | undefined;
  return po?.anthropic?.cacheControl?.type === "ephemeral";
}

const context = {
  workspace: "/workspace",
  time: new Date("2026-01-01T00:00:00Z"),
  timezone: "UTC",
  sandbox: { summary: { runtime: "node", platform: "linux" }, workspace: "/workspace" },
  scenario: undefined,
} as unknown as RuntimeContext;

const deps = {} as ToolBuildDeps;
const base = { context, instructions: "CONSTITUTION", deps };

afterEach(() => vi.restoreAllMocks());

describe("instructionsBuilder.build — static/dynamic cache grouping", () => {
  it("Anthropic: static prefix cached + env in an uncached trailing block", async () => {
    const out = await instructionsBuilder.build({ ...base, toolKeys: [] }, "claude-opus-4-8");

    expect(Array.isArray(out)).toBe(true);
    const arr = out as SystemModelMessage[];
    expect(arr).toHaveLength(2);

    // 静态前缀:带断点、含宪法、不含 env。
    expect(cached(arr[0])).toBe(true);
    expect(arr[0].content).toContain("CONSTITUTION");
    expect(arr[0].content).not.toContain("Execution Environment");

    // 动态尾块:裸块、含 env。
    expect(cached(arr[1])).toBe(false);
    expect(arr[1].content).toContain("Execution Environment");

    // system 侧恰好 1 个断点(零余量 4-cap 里 ① 只占一个)。
    expect(arr.filter(cached)).toHaveLength(1);
  });

  it("Anthropic: memory lands in the uncached tail, never in the cached prefix", async () => {
    // 隔离工具渲染 —— 只验分组,不拉真实工具 prompt。
    vi.spyOn(toolRegistry, "buildInstructions").mockResolvedValue("");

    const out = (await instructionsBuilder.build(
      { ...base, toolKeys: [TOOL_NAME_MEMORY], memory: "MEMKEY: an index line" },
      "claude-opus-4-8",
    )) as SystemModelMessage[];

    const [staticBlock, tailBlock] = [out[0], out[out.length - 1]];
    expect(staticBlock.content).toContain("CONSTITUTION");
    expect(staticBlock.content).not.toContain("MEMKEY"); // memory 不在缓存前缀
    expect(cached(staticBlock)).toBe(true);

    expect(tailBlock.content).toContain("MEMKEY"); // memory 在动态尾块
    expect(tailBlock.content).toContain("Execution Environment");
    expect(cached(tailBlock)).toBe(false);
    expect(out.filter(cached)).toHaveLength(1);
  });

  it("non-Anthropic: one plain string, no cache markers, both groups present", async () => {
    const out = await instructionsBuilder.build({ ...base, toolKeys: [] }, "gpt-4o");

    expect(typeof out).toBe("string");
    expect(out).toContain("CONSTITUTION");
    expect(out).toContain("Execution Environment");
  });
});
