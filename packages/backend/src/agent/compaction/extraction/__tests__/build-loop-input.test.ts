/**
 * buildLoopInput unit tests.
 *
 * Invariants:
 * 1. Decision context goes at the head as a system-role ModelMessage.
 * 2. Only R_{n-1} raw is kept; R_{n-2} and older are DROPPED from prefix.
 * 3. Tail (in-progress R_n) is appended verbatim.
 * 4. Throws if `compactionRepo` is missing from deps (caller wiring bug).
 * 5. Empty active entries → no decision context system message in output.
 */

import { describe, expect, it, vi } from "vitest";

import type { CompactionEntry, ZapvolMessage } from "@zapvol/common";

import type { CompactionRepository } from "../../../../repositories/compaction-repository";
import type { CompactionDeps } from "../../types";
import { buildLoopInput } from "../build-loop-input";

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

function userMsg(id: string, text: string): ZapvolMessage {
  return { id, role: "user", parts: [{ type: "text", text }] } as unknown as ZapvolMessage;
}

function assistantMsg(id: string, text: string): ZapvolMessage {
  return { id, role: "assistant", parts: [{ type: "text", text }] } as unknown as ZapvolMessage;
}

function metaMsg(id: string): ZapvolMessage {
  return {
    id,
    role: "meta",
    parts: [],
    metadata: { subtype: "compact_boundary", createdAt: Date.now() },
  } as unknown as ZapvolMessage;
}

function makeEntry(id: number, statement: string, assistantId: string): CompactionEntry {
  return {
    id,
    taskId: "t1",
    entryType: "fact",
    content: { statement },
    confidence: "high",
    assistantId,
    addedAt: new Date(),
    supersededByEntryId: null,
    supersededAt: null,
    supersededReason: null,
  };
}

function createRepo(entries: CompactionEntry[] = []): CompactionRepository {
  return {
    findActiveEntries: vi.fn().mockResolvedValue(entries),
    findEntriesByType: vi.fn().mockResolvedValue([]),
    appendEntries: vi.fn().mockResolvedValue([]),
    supersedeEntries: vi.fn().mockResolvedValue(undefined),
    findTurnMessages: vi.fn().mockResolvedValue(null),
    findPrevAssistantId: vi.fn().mockResolvedValue(null),
    commitExtraction: vi.fn().mockResolvedValue({ insertedEntries: [] }),
  };
}

function createDeps(repo: CompactionRepository | undefined): CompactionDeps {
  return {
    taskId: "test-task",
    storage: { read: async () => null, write: async () => {} },
    toolDataStore: {
      write: async (toolCallId) => `mock://${toolCallId}`,
      read: async () => null,
    },
    createModel: () => {
      throw new Error("should not be called in buildLoopInput");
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
    compactionRepo: repo,
  };
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe("buildLoopInput", () => {
  it("throws if compactionRepo is missing (caller wiring bug)", async () => {
    const deps = createDeps(undefined);
    await expect(buildLoopInput([userMsg("u1", "hi")], deps)).rejects.toThrow(/requires compactionRepo/);
  });

  it("empty messages + empty entries → empty modelMessages", async () => {
    const repo = createRepo([]);
    const deps = createDeps(repo);

    const result = await buildLoopInput([], deps);

    expect(result.modelMessages).toHaveLength(0);
    expect(repo.findActiveEntries).toHaveBeenCalledWith("test-task");
  });

  it("only tail (first turn starting) → no decision context, only tail in modelMessages", async () => {
    const repo = createRepo([]);
    const deps = createDeps(repo);

    const result = await buildLoopInput([userMsg("u1", "do thing")], deps);

    expect(result.modelMessages).toHaveLength(1);
    expect(result.modelMessages[0].role).toBe("user");
  });

  it("with active entries → decision context prepended as system message", async () => {
    const repo = createRepo([makeEntry(1, "Auth in /src/auth.ts", "a1")]);
    const deps = createDeps(repo);

    const result = await buildLoopInput(
      [userMsg("u1", "previous"), assistantMsg("a1", "did the auth thing"), userMsg("u2", "next ask")],
      deps,
    );

    expect(result.modelMessages[0].role).toBe("system");
    expect(result.modelMessages[0].content).toContain("Decision Context");
    expect(result.modelMessages[0].content).toContain("Auth in /src/auth.ts");
    expect(result.modelMessages[0].content).toContain("view_turn(a1)");
  });

  it("only the LAST completed turn (R_{n-1}) included; older turns dropped", async () => {
    const repo = createRepo([]);
    const deps = createDeps(repo);

    const result = await buildLoopInput(
      [
        // R_1 — should be dropped
        userMsg("u1", "first ask"),
        assistantMsg("a1", "first reply"),
        // R_2 — should be dropped
        userMsg("u2", "second ask"),
        assistantMsg("a2", "second reply"),
        // R_3 — last complete turn, KEPT
        userMsg("u3", "third ask"),
        assistantMsg("a3", "third reply"),
        // tail (R_4 in-progress)
        userMsg("u4", "fourth ask"),
      ],
      deps,
    );

    // 1 user(u3) + 1 assistant(a3) + 1 tail user(u4) = 3 model messages
    expect(result.modelMessages).toHaveLength(3);
    // Verify it's the LAST turn, not an earlier one. ModelMessage user content
    // is a string for simple text parts.
    const userMessages = result.modelMessages.filter((m) => m.role === "user");
    const userTexts = userMessages.map((m) => (typeof m.content === "string" ? m.content : JSON.stringify(m.content)));
    expect(userTexts.some((t) => t.includes("third ask"))).toBe(true);
    expect(userTexts.some((t) => t.includes("fourth ask"))).toBe(true);
    // First/second asks should NOT appear.
    expect(userTexts.some((t) => t.includes("first ask"))).toBe(false);
    expect(userTexts.some((t) => t.includes("second ask"))).toBe(false);
  });

  it("LoopInput shape is just { modelMessages } — no fields", async () => {
    const repo = createRepo([]);
    const deps = createDeps(repo);

    const result = await buildLoopInput([userMsg("u1", "x"), assistantMsg("a1", "y")], deps);

    expect(Object.keys(result)).toEqual(["modelMessages"]);
  });

  it("meta messages (compact_boundary) are stripped from the prefix", async () => {
    const repo = createRepo([]);
    const deps = createDeps(repo);

    const result = await buildLoopInput(
      [userMsg("u1", "ask"), assistantMsg("a1", "reply"), metaMsg("m1"), userMsg("u2", "next")],
      deps,
    );

    // u1+a1+u2 (m1 filtered) → 3 messages
    expect(result.modelMessages).toHaveLength(3);
    expect(result.modelMessages.every((m) => m.role !== "system")).toBe(true);
    expect(result.modelMessages.every((m) => m.role === "user" || m.role === "assistant")).toBe(true);
  });

  it("assistant-only messages (no preceding user) → assistant kept as orphan + tail", async () => {
    // Edge case: chained-assistant / scheduled-run-bootstrap where the last
    // assistant has no paired user. splitMessagesForPrefix returns `orphanAssistant` (not
    // `lastTurn`), and the assistant is included alone so the model still sees
    // its own most recent output. Dropping it would erase prior history entirely.
    const repo = createRepo([]);
    const deps = createDeps(repo);

    const result = await buildLoopInput([assistantMsg("a1", "standalone assistant"), userMsg("u1", "new ask")], deps);

    // a1 is orphan-included; u1 is tail. Both reach the model.
    expect(result.modelMessages).toHaveLength(2);
    expect(result.modelMessages[0].role).toBe("assistant");
    expect(result.modelMessages[1].role).toBe("user");
  });
});
