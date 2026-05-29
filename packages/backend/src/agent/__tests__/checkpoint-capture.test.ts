/**
 * Unit tests for `createCheckpointCapture` —— round 收尾时把压缩态打包成可持久化纯对象的闭包。
 *
 * 关键不变量:
 * 1. `newBoundary` 累积写 —— 含 prev 的 + 本轮 setup 阶段决策 + step-time 激活的 round
 * 2. `newBoundary` 为 null ⇒ 本轮无新增压缩(round 数 ≤ prevBoundary)
 * 3. `inProgressRound` 始终 snapshot —— finalizeRound 据 awaitingHitl 决定是否持久化
 * 4. 闭包结构上只持 stepCompactor 引用(getter 活的)—— 防止钉住 streamText 闭包链
 */

import { describe, expect, it } from "vitest";

import type { CompactBoundaryMetadata } from "@zapvol/common";

import type { MessageCompaction, RoundReplacement } from "../compaction/types";
import { createCheckpointCapture } from "../run-agent-loop";

/** Stub compactor with the getter surface required by createCheckpointCapture. */
function compactorStub(toolMap: Record<string, unknown>, activated: RoundReplacement[]) {
  return {
    apply: async () => {
      throw new Error("not used in this test");
    },
    get toolMap() {
      return new Map(Object.entries(toolMap));
    },
    get roundCompactedCount() {
      return activated.length;
    },
    get activatedExtraRounds() {
      return activated.length;
    },
    get activatedRoundReplacements(): readonly RoundReplacement[] {
      return activated;
    },
    get compactedToolIds() {
      return Object.keys(toolMap);
    },
    get serializedToolCompactions() {
      return toolMap;
    },
  };
}

function fakeReplacement(roundIndex: number, assistantId: string): RoundReplacement {
  return {
    roundIndex,
    assistantId,
    roundStart: roundIndex * 2,
    // assistantSummary content not used here
    assistantSummary: { id: `m-${assistantId}`, role: "assistant", parts: [] } as RoundReplacement["assistantSummary"],
    tokenReduction: 100,
    originalTokens: 200,
    summaryTokens: 50,
  };
}

describe("createCheckpointCapture", () => {
  it("first round + no prior boundary + no new compaction → newBoundary is null", () => {
    const compactor = compactorStub({ T1: { type: "tool-x" } }, []);

    const snap = createCheckpointCapture(
      { summarized: [], dropped: [] },
      compactor,
      null,
      new Map<string, MessageCompaction>(),
    )();

    expect(snap.newBoundary).toBeNull();
    expect(snap.inProgressRound?.toolCompactions).toEqual({ T1: { type: "tool-x" } });
    expect(snap.inProgressRound?.activatedExtraRounds).toBe(0);
  });

  it("setup phase compresses 1 round → newBoundary lists 1 summarized assistantId", () => {
    const compactor = compactorStub({}, []);
    const compactionMap = new Map<string, MessageCompaction>([
      [
        "a1",
        {
          roundSummary: { results: [], fileChanges: [], facts: [], keyDecisions: [] },
          originalTokens: 5000,
          summaryTokens: 300,
        },
      ],
    ]);

    const snap = createCheckpointCapture({ summarized: ["a1"], dropped: [] }, compactor, null, compactionMap)();

    expect(snap.newBoundary).not.toBeNull();
    expect(snap.newBoundary!.rounds).toEqual([
      { assistantId: "a1", status: "summary", originalTokens: 5000, summaryTokens: 300 },
    ]);
    expect(snap.newBoundary!.triggeredBy).toBe("setup");
  });

  it("step-time C3 激活 1 extra round → triggeredBy='C3',rounds appended after setup", () => {
    const activated = [fakeReplacement(1, "a2")];
    const compactor = compactorStub({}, activated);
    const compactionMap = new Map<string, MessageCompaction>([
      [
        "a1",
        {
          roundSummary: { results: [], fileChanges: [], facts: [], keyDecisions: [] },
          originalTokens: 5000,
          summaryTokens: 300,
        },
      ],
    ]);

    const snap = createCheckpointCapture({ summarized: ["a1"], dropped: [] }, compactor, null, compactionMap)();

    expect(snap.newBoundary).not.toBeNull();
    expect(snap.newBoundary!.rounds).toHaveLength(2);
    expect(snap.newBoundary!.rounds[0].assistantId).toBe("a1");
    expect(snap.newBoundary!.rounds[1].assistantId).toBe("a2");
    expect(snap.newBoundary!.rounds[1].originalTokens).toBe(200);
    expect(snap.newBoundary!.rounds[1].summaryTokens).toBe(50);
    expect(snap.newBoundary!.triggeredBy).toBe("C3");
  });

  it("nothing changed vs prevBoundary → newBoundary is null (no write)", () => {
    const prevBoundary: CompactBoundaryMetadata = {
      createdAt: Date.now() - 1000,
      subtype: "compact_boundary",
      rounds: [{ assistantId: "a1", status: "summary", originalTokens: 5000, summaryTokens: 300 }],
      triggeredBy: "setup",
      preTokens: 80_000,
    };
    const compactor = compactorStub({}, []);
    const compactionMap = new Map<string, MessageCompaction>();

    // setup 现在也只算 a1 一个(压缩标记已记录的)→ 与 prev 长度相等,无新增
    const snap = createCheckpointCapture({ summarized: ["a1"], dropped: [] }, compactor, prevBoundary, compactionMap)();

    expect(snap.newBoundary).toBeNull();
  });

  it("dropped + summarized 顺序:dropped 先,summarized 后", () => {
    const compactor = compactorStub({}, []);
    const compactionMap = new Map<string, MessageCompaction>([
      [
        "a1",
        {
          roundSummary: { results: [], fileChanges: [], facts: [], keyDecisions: [] },
          originalTokens: 5000,
          summaryTokens: 300,
        },
      ],
      [
        "a2",
        {
          roundSummary: { results: [], fileChanges: [], facts: [], keyDecisions: [] },
          originalTokens: 4000,
          summaryTokens: 250,
        },
      ],
    ]);

    const snap = createCheckpointCapture({ summarized: ["a2"], dropped: ["a1"] }, compactor, null, compactionMap)();

    expect(snap.newBoundary!.rounds.map((r) => r.assistantId)).toEqual(["a1", "a2"]);
    expect(snap.newBoundary!.rounds[0].status).toBe("dropped");
    expect(snap.newBoundary!.rounds[1].status).toBe("summary");
  });

  it("inProgressRound 始终 snapshot —— round 自然完成 / HITL pause 都由 finalizeRound 决定是否持久化", () => {
    const compactor = compactorStub({ T1: { x: 1 }, T2: { y: 2 } }, [fakeReplacement(0, "a1")]);

    const snap = createCheckpointCapture(
      { summarized: [], dropped: [] },
      compactor,
      null,
      new Map<string, MessageCompaction>(),
    )();

    expect(snap.inProgressRound).toEqual({
      toolCompactions: { T1: { x: 1 }, T2: { y: 2 } },
      activatedExtraRounds: 1,
    });
  });

  it("defensive snapshot —— capture() 重新读 getter,每次返回当前 stepCompactor 状态", () => {
    let currentToolMap: Record<string, unknown> = { T1: { x: 1 } };
    let currentActivated: RoundReplacement[] = [];

    const fakeCompactor = {
      apply: async () => {
        throw new Error("not used in this test");
      },
      get toolMap() {
        return new Map(Object.entries(currentToolMap));
      },
      get roundCompactedCount() {
        return currentActivated.length;
      },
      get activatedExtraRounds() {
        return currentActivated.length;
      },
      get activatedRoundReplacements(): readonly RoundReplacement[] {
        return currentActivated;
      },
      get compactedToolIds() {
        return Object.keys(currentToolMap);
      },
      get serializedToolCompactions() {
        return currentToolMap;
      },
    };

    const capture = createCheckpointCapture(
      { summarized: [], dropped: [] },
      fakeCompactor,
      null,
      new Map<string, MessageCompaction>(),
    );
    const snap1 = capture();

    // Mutate compactor's state after first capture
    currentToolMap = { T1: { x: 1 }, T2: { y: 2 } };
    currentActivated = [fakeReplacement(0, "a1"), fakeReplacement(1, "a2"), fakeReplacement(2, "a3")];

    // snap1 是结构化对象,immutable;snap2 反映新状态(getter 活的)
    const snap2 = capture();
    expect(snap2.inProgressRound?.activatedExtraRounds).toBe(3);
    expect(snap2.newBoundary!.rounds).toHaveLength(3);

    // snap1 的不变性靠 finalizeRound 调用时一次 capture + 立即写盘的契约保证
    expect(snap1.inProgressRound?.activatedExtraRounds).toBe(0);
    expect(snap1.newBoundary).toBeNull();
  });
});
