/**
 * turn-job (rolling fold driver) unit tests.
 *
 * - `pickTurnUserAndAssistant`: pure turn reconstruction (position-strict).
 * - `runCompactionJob`: the one-turn-delay driver — no-op first turn, ordering
 *   deferral, and the happy-path commit. LLM call is mocked.
 */

import { beforeEach, describe, expect, it, vi } from "vitest";

import type { CompactionJobRow, ZapvolMessage } from "@zapvol/common";

import type { CompactionJobRepository } from "../../../../repositories/compaction-job-repository";
import type { CompactionRepository } from "../../../../repositories/compaction-repository";
import type { CompactionDeps } from "../../types";
import { DeferredFoldError, pickTurnUserAndAssistant, runCompactionJob } from "../turn-job";

vi.mock("../../../ai", () => ({ aiGenerateText: vi.fn() }));
import { aiGenerateText } from "../../../ai";
const mockedGenerate = vi.mocked(aiGenerateText);

// ---------------------------------------------------------------------------
// pickTurnUserAndAssistant — unchanged pure helper
// ---------------------------------------------------------------------------

describe("pickTurnUserAndAssistant", () => {
  const user = { id: "u1", role: "user", parts: [] } as unknown as ZapvolMessage;
  const asst = { id: "a1", role: "assistant", parts: [] } as unknown as ZapvolMessage;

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
    const a0 = { id: "a0", role: "assistant", parts: [] } as unknown as ZapvolMessage;
    expect(pickTurnUserAndAssistant([a0, asst])).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// runCompactionJob — fold driver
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
    addedEntryCount: null,
    supersededEntryCount: null,
    ...over,
  };
}

function userMsg(id: string): ZapvolMessage {
  return { id, role: "user", parts: [{ type: "text", text: "ask" }] } as unknown as ZapvolMessage;
}
function asstMsg(id: string): ZapvolMessage {
  return { id, role: "assistant", parts: [{ type: "text", text: "reply" }] } as unknown as ZapvolMessage;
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
    findLatestReadySummary: vi.fn().mockResolvedValue(null),
    findTurnMessages: vi.fn().mockResolvedValue([userMsg("u1"), asstMsg("a1")]),
    findPrevAssistantId: vi.fn().mockResolvedValue("a1"),
    commitSummary: vi.fn().mockResolvedValue({ summary: null }),
    ...over,
  };
}

function makeDeps(repo: CompactionRepository, jobRepo: CompactionJobRepository): CompactionDeps {
  return {
    taskId: "t1",
    storage: { read: async () => null, write: async () => {} },
    toolDataStore: { write: async (id) => `mock://${id}`, read: async () => null },
    createModel: () => ({}) as never,
    contextWindow: 100_000,
    compactionModelId: "test-model",
    logger: { debug() {}, info() {}, warn() {}, error() {}, child() { return this; } },
    compactionRepo: repo,
    compactionJobRepo: jobRepo,
  };
}

describe("runCompactionJob", () => {
  beforeEach(() => mockedGenerate.mockReset());

  it("first turn (no prior turn to fold) → markReady no-op, no commit", async () => {
    const repo = makeRepo({ findPrevAssistantId: vi.fn().mockResolvedValue(null) });
    const jobRepo = makeJobRepo();
    await runCompactionJob({ taskId: "t1", assistantId: "a1", deps: makeDeps(repo, jobRepo) });

    expect(jobRepo.markReady).toHaveBeenCalledWith(expect.anything(), "heuristic");
    expect(repo.commitSummary).not.toHaveBeenCalled();
  });

  it("prev fold not ready → markPending + throws DeferredFoldError, no commit", async () => {
    const repo = makeRepo();
    const jobRepo = makeJobRepo({
      findJobByAssistantId: vi.fn().mockResolvedValue(jobRow({ assistantId: "a1", status: "processing" })),
    });
    await expect(
      runCompactionJob({ taskId: "t1", assistantId: "a2", deps: makeDeps(repo, jobRepo) }),
    ).rejects.toBeInstanceOf(DeferredFoldError);

    expect(jobRepo.markPending).toHaveBeenCalled();
    expect(repo.commitSummary).not.toHaveBeenCalled();
  });

  it("happy path → folds R_{n-1} and commits the summary anchored at it", async () => {
    mockedGenerate.mockResolvedValue({ text: "<summary>folded narrative</summary>" } as never);
    const repo = makeRepo();
    const jobRepo = makeJobRepo();
    await runCompactionJob({ taskId: "t1", assistantId: "a2", deps: makeDeps(repo, jobRepo) });

    expect(repo.commitSummary).toHaveBeenCalledTimes(1);
    const arg = (repo.commitSummary as ReturnType<typeof vi.fn>).mock.calls[0][1];
    expect(arg.summary.assistantId).toBe("a1"); // anchored at the folded turn (one-turn delay)
    expect(arg.summary.payload.summary).toContain("folded narrative");
    expect(arg.summary.fallbackTier).toBe("primary");
  });

  it("already-ready job → early return, no fold", async () => {
    const repo = makeRepo();
    const jobRepo = makeJobRepo({ upsertJob: vi.fn().mockResolvedValue(jobRow({ status: "ready" })) });
    await runCompactionJob({ taskId: "t1", assistantId: "a2", deps: makeDeps(repo, jobRepo) });

    expect(repo.findPrevAssistantId).not.toHaveBeenCalled();
    expect(repo.commitSummary).not.toHaveBeenCalled();
  });
});
