/**
 * 验证 stage summary 的最小数据契约（状态机 §8.5）。
 *
 * `formatStageSummaryInline`（在 `tiers/segment.ts`）依赖 StageSummary 的 4 个字段都存在，
 * 用 `makeDropStageSummary` 的输出反向证明 drop placeholder 满足同一契约 ——
 * inline 重组对真实 LLM 摘要和 drop 兜底 byte-identical 处理。
 *
 * 完整 inline 格式覆盖在 mock-LLM 触发 stage compaction 的 integration 测试里。
 */

import { describe, expect, it } from "vitest";

import { makeDropStageSummary } from "../tiers/segment";
import type { StageGroup } from "../types";

function makeGroup(): StageGroup {
  return {
    displayTodo: { id: "td_1", content: "test goal", status: "done" },
    anchorToolCallId: "anchor",
    parts: [],
    startPartIndex: 0,
    completed: true,
    todos: [],
  };
}

describe("Stage summary text 格式约束（状态机 §8.5）", () => {
  it("drop placeholder summary 是合法 StageSummary（可被 cached.set + writeStageCache 直接消费）", () => {
    const group = makeGroup();
    const result = makeDropStageSummary(group);

    // inline 重组依赖：summary.stageGoal / results / fileChanges / keyDecisions 都有
    expect(result).toMatchObject({
      stageGoal: expect.any(String),
      results: expect.any(Array),
      fileChanges: expect.any(Array),
      keyDecisions: expect.any(Array),
    });
  });
});
