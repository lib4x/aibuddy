/**
 * turn-job (rolling summarization driver) unit tests.
 *
 * - `pickTurnUserAndAssistant`: pure turn reconstruction (position-strict).
 * - `runCompactionJob`: the eager summarize-self driver — first turn summarizes R_1 from an
 *   empty summary, ordering deferral on the predecessor, and the happy-path commit
 *   anchored at the just-completed turn. LLM call is mocked.
 */

import { beforeEach, describe, expect, it, vi } from "vitest";

import type { CompactionJobRow, AppMessage } from "@zapvol/common";

import type { CompactionJobRepository } from "../../../../repositories/compaction-job-repository";
import type { CompactionRepository } from "../../../../repositories/compaction-repository";
import { aiGenerateText } from "../../../ai";
import type { CompactionDeps } from "../../types";
import { pickTurnUserAndAssistant } from "../reconstruct";
import { DeferredSummarizeError, runCompactionJob } from "../turn-job";

vi.mock("../../../ai", () => ({ aiGenerateText: vi.fn() }));

const mockedGenerate = vi.mocked(aiGenerateText);

// ---------------------------------------------------------------------------
// pickTurnUserAndAssistant — unchanged pure helper
// ---------------------------------------------------------------------------

describe("pickTurnUserAndAssistant", () => {
  const user = { id: "u1", role: "user", parts: [] } as unknown as AppMessage;
  const asst = { id: "a1", role: "assistant", parts: [] } as unknown as AppMessage;

  it("[user, assistant] → {user, assistant}", () => {
    const turn = pickTurnUserAndAssistant([user, asst]);
    expect(turn?.user.id).toBe("u1");
    expect(turn?.assistant.id).toBe("a1");
  });

  it("position-strict: assistant must be last; [assistant, user] → null", () => {
    expect(pickTurnUserAndAssistant([asst, user])).toBeNull();
  });

  it("assistant alone (no user) → null", () => {
    expect(pickTurnUserAndAssistant([asst])).toBeNull();
  });

  it("empty → null", () => {
    expect(pickTurnUserAndAssistant([])).toBeNull();
  });

  it("chained assistant [prev_assistant, target_assistant] → null (no user anchor)", () => {
    const a0 = { id: "a0", role: "assistant", parts: [] } as unknown as AppMessage;
    expect(pickTurnUserAndAssistant([a0, asst])).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// runCompactionJob — summarize driver
// ---------------------------------------------------------------------------

function jobRow(over: Partial<CompactionJobRow> = {}): CompactionJobRow {
  return {
    taskId: "t1",
    assistantId: "a2",
    status: "pending",
    fallbackTier: null,
    enqueuedAt: new Date(),
    processingAt: null,
    completedAt: null,
    attemptCount: 0,
    error: null,
    ...over,
  };
}

function userMsg(id: string): AppMessage {
  return { id, role: "user", parts: [{ type: "text", text: "ask" }] } as unknown as AppMessage;
}
function asstMsg(id: string): AppMessage {
  return { id, role: "assistant", parts: [{ type: "text", text: "reply" }] } as unknown as AppMessage;
}

function makeJobRepo(over: Partial<CompactionJobRepository> = {}): CompactionJobRepository {
  return {
    upsertJob: vi.fn().mockResolvedValue(jobRow()),
    findJobByAssistantId: vi.fn().mockResolvedValue(jobRow({ assistantId: "a1", status: "ready" })),
    markPending: vi.fn().mockResolvedValue(undefined),
    markProcessing: vi.fn().mockResolvedValue(true),
    markReady: vi.fn().mockResolvedValue(undefined),
    markFailed: vi.fn().mockResolvedValue(undefined),
    ...over,
  };
}

function makeRepo(over: Partial<CompactionRepository> = {}): CompactionRepository {
  return {
    findLatestSummary: vi.fn().mockResolvedValue(null),
    findSummaryAtOrBefore: vi.fn().mockResolvedValue(null),
    findSummariesUpTo: vi.fn().mockResolvedValue([]),
    findTurnMessages: vi.fn().mockResolvedValue([userMsg("u1"), asstMsg("a1")]),
    findPrevAssistantId: vi.fn().mockResolvedValue("a1"),
    commitSummary: vi.fn().mockResolvedValue({ summary: null }),
    ...over,
  };
}

function makeDeps(): CompactionDeps {
  return {
    taskId: "t1",
    storage: { read: async () => null, write: async () => {} },
    toolDataStore: { write: async (id) => `mock://${id}`, read: async () => null },
    createModel: () => ({}) as never,
    contextWindow: 100_000,
    compactionModel: { id: "test-model", contextWindow: 200_000 },
  };
}

describe("runCompactionJob", () => {
  beforeEach(() => mockedGenerate.mockReset());

  it("first turn (prev=null) → summarizes R_1 from empty summary, commits anchored at it, no ordering dep", async () => {
    mockedGenerate.mockResolvedValue({
      text: "<summary>first turn summarized</summary>",
      usage: { inputTokens: 10, outputTokens: 5 },
    } as never);
    const repo = makeRepo({ findPrevAssistantId: vi.fn().mockResolvedValue(null) });
    const jobRepo = makeJobRepo();
    await runCompactionJob({
      taskId: "t1",
      assistantId: "a1",
      deps: makeDeps(),
      compactionRepo: repo,
      compactionJobRepo: jobRepo,
    });

    // No predecessor → ordering check skipped entirely → still summarizes + commits.
    expect(jobRepo.findJobByAssistantId).not.toHaveBeenCalled();
    expect(repo.commitSummary).toHaveBeenCalledTimes(1);
    const arg = (repo.commitSummary as ReturnType<typeof vi.fn>).mock.calls[0][1];
    expect(arg.summary.assistantId).toBe("a1");
  });

  it("prev summarize not ready → markPending + throws DeferredSummarizeError, no commit", async () => {
    const repo = makeRepo();
    const jobRepo = makeJobRepo({
      findJobByAssistantId: vi.fn().mockResolvedValue(jobRow({ assistantId: "a1", status: "processing" })),
    });
    await expect(
      runCompactionJob({
        taskId: "t1",
        assistantId: "a2",
        deps: makeDeps(),
        compactionRepo: repo,
        compactionJobRepo: jobRepo,
      }),
    ).rejects.toBeInstanceOf(DeferredSummarizeError);

    expect(jobRepo.markPending).toHaveBeenCalled();
    expect(repo.commitSummary).not.toHaveBeenCalled();
  });

  it("prev summarize FAILED → does not block, summarizes against latest summary + commits (no DeferredSummarizeError)", async () => {
    // A `failed` predecessor never becomes `ready`; blocking on it would freeze the
    // whole downstream chain forever. The driver must proceed, summarizing R_n onto the
    // latest committed generation (a gap over the failed turn), not defer.
    mockedGenerate.mockResolvedValue({
      text: "<summary>summarized past the gap</summary>",
      usage: { inputTokens: 10, outputTokens: 5 },
    } as never);
    const repo = makeRepo();
    const jobRepo = makeJobRepo({
      findJobByAssistantId: vi.fn().mockResolvedValue(jobRow({ assistantId: "a1", status: "failed" })),
    });
    await runCompactionJob({
      taskId: "t1",
      assistantId: "a2",
      deps: makeDeps(),
      compactionRepo: repo,
      compactionJobRepo: jobRepo,
    });

    expect(jobRepo.markPending).not.toHaveBeenCalled();
    expect(repo.commitSummary).toHaveBeenCalledTimes(1);
    const arg = (repo.commitSummary as ReturnType<typeof vi.fn>).mock.calls[0][1];
    expect(arg.summary.assistantId).toBe("a2");
  });

  it("happy path → summarizes the just-completed turn (self) and commits anchored at it", async () => {
    mockedGenerate.mockResolvedValue({
      text: "<summary>summarized narrative</summary>",
      usage: { inputTokens: 10, outputTokens: 5 },
    } as never);
    const repo = makeRepo();
    const jobRepo = makeJobRepo();
    await runCompactionJob({
      taskId: "t1",
      assistantId: "a2",
      deps: makeDeps(),
      compactionRepo: repo,
      compactionJobRepo: jobRepo,
    });

    // Reconstructs the just-completed turn (a2), not its predecessor.
    expect(repo.findTurnMessages).toHaveBeenCalledWith("t1", "a2");
    expect(repo.commitSummary).toHaveBeenCalledTimes(1);
    const arg = (repo.commitSummary as ReturnType<typeof vi.fn>).mock.calls[0][1];
    expect(arg.summary.assistantId).toBe("a2"); // anchored at the just-completed turn (eager summarize-self)
    expect(arg.summary.payload.summary).toContain("summarized narrative");
    expect(arg.summary.fallbackTier).toBe("primary");
  });

  it("already-ready job → early return, no summarize", async () => {
    const repo = makeRepo();
    const jobRepo = makeJobRepo({ upsertJob: vi.fn().mockResolvedValue(jobRow({ status: "ready" })) });
    await runCompactionJob({
      taskId: "t1",
      assistantId: "a2",
      deps: makeDeps(),
      compactionRepo: repo,
      compactionJobRepo: jobRepo,
    });

    expect(repo.findPrevAssistantId).not.toHaveBeenCalled();
    expect(repo.commitSummary).not.toHaveBeenCalled();
  });
});
