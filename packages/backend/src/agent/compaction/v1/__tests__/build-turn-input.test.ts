/**
 * buildTurnInput unit tests (V6 rolling read path).
 *
 * Invariants:
 * 1. Rolling summary (if any) renders as a head system-role ModelMessage (Task Context).
 * 2. Raw window = messages AFTER the summary's anchor (folded turns dropped).
 * 3. No rolling summary (cold start / no repo) → all non-meta messages raw, no system msg.
 * 4. Dangling anchor (not found in messages) → fall back to all-raw, never throws.
 * 5. meta messages are stripped from the prefix.
 */

import { describe, expect, it, vi } from "vitest";

import type { RollingSummary, ZapvolMessage } from "@zapvol/common";

import type { CompactionRepository } from "../../../../repositories/compaction-repository";
import type { CompactionDeps } from "../../types";
import { buildTurnInput } from "../build-turn-input";

function userMsg(id: string, text: string): ZapvolMessage {
  return { id, role: "user", parts: [{ type: "text", text }] } as unknown as ZapvolMessage;
}
function assistantMsg(id: string, text: string): ZapvolMessage {
  return { id, role: "assistant", parts: [{ type: "text", text }] } as unknown as ZapvolMessage;
}
function metaMsg(id: string): ZapvolMessage {
  return { id, role: "meta", parts: [], metadata: { subtype: "compact_boundary" } } as unknown as ZapvolMessage;
}

function summaryRow(assistantId: string, summary: string): RollingSummary {
  return {
    id: 1,
    taskId: "test-task",
    assistantId,
    payload: { summary, touched: [] },
    fallbackTier: "primary",
    createdAt: new Date(),
  };
}

function createRepo(latest: RollingSummary | null): CompactionRepository {
  return {
    findLatestReadySummary: vi.fn().mockResolvedValue(latest),
    findTurnMessages: vi.fn().mockResolvedValue(null),
    findPrevAssistantId: vi.fn().mockResolvedValue(null),
    commitSummary: vi.fn().mockResolvedValue({ summary: latest }),
  };
}

function createDeps(repo: CompactionRepository | undefined): CompactionDeps {
  return {
    taskId: "test-task",
    storage: { read: async () => null, write: async () => {} },
    toolDataStore: { write: async (id) => `mock://${id}`, read: async () => null },
    createModel: () => {
      throw new Error("createModel must not be called in buildTurnInput");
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

describe("buildTurnInput (rolling)", () => {
  it("no compactionRepo (isolated path) → no system msg, all raw", async () => {
    const result = await buildTurnInput([userMsg("u1", "hi")], createDeps(undefined));
    expect(result.modelMessages.some((m) => m.role === "system")).toBe(false);
    expect(result.modelMessages).toHaveLength(1);
  });

  it("no rolling summary (cold start) → all messages raw, no Task Context", async () => {
    const repo = createRepo(null);
    const result = await buildTurnInput([userMsg("u1", "first ask"), assistantMsg("a1", "reply")], createDeps(repo));
    expect(repo.findLatestReadySummary).toHaveBeenCalledWith("test-task");
    expect(result.modelMessages.some((m) => m.role === "system")).toBe(false);
    expect(result.modelMessages).toHaveLength(2);
  });

  it("rolling summary present → Task Context system msg + raw window after anchor", async () => {
    const repo = createRepo(summaryRow("a1", "1. Intent: prior work\n2. Files: /src/x.ts"));
    const result = await buildTurnInput(
      [
        userMsg("u1", "first ask"), // covered by Σ@a1 → dropped
        assistantMsg("a1", "first reply"), // = anchor → dropped
        userMsg("u2", "second ask"), // raw window
        assistantMsg("a2", "second reply"),
        userMsg("u3", "tail"),
      ],
      createDeps(repo),
    );

    expect(result.modelMessages[0].role).toBe("system");
    expect(result.modelMessages[0].content).toContain("## Task Context");
    expect(result.modelMessages[0].content).toContain("/src/x.ts");

    const convo = result.modelMessages.slice(1);
    const texts = convo.map((m) => (typeof m.content === "string" ? m.content : JSON.stringify(m.content)));
    expect(texts.some((t) => t.includes("second ask"))).toBe(true);
    expect(texts.some((t) => t.includes("tail"))).toBe(true);
    // Folded turn (through a1) must NOT appear in the raw window.
    expect(texts.some((t) => t.includes("first ask"))).toBe(false);
    expect(texts.some((t) => t.includes("first reply"))).toBe(false);
  });

  it("dangling anchor (not in messages) → fall back to all-raw, no throw", async () => {
    const repo = createRepo(summaryRow("a-missing", "summary"));
    const result = await buildTurnInput(
      [userMsg("u1", "ask"), assistantMsg("a1", "reply"), userMsg("u2", "tail")],
      createDeps(repo),
    );
    // Anchor absent → window = all non-meta. The summary still renders (Σ exists).
    const convo = result.modelMessages.filter((m) => m.role !== "system");
    const texts = convo.map((m) => (typeof m.content === "string" ? m.content : JSON.stringify(m.content)));
    expect(texts.some((t) => t.includes("ask"))).toBe(true);
    expect(texts.some((t) => t.includes("reply"))).toBe(true);
    expect(texts.some((t) => t.includes("tail"))).toBe(true);
  });

  it("meta messages are stripped from the prefix", async () => {
    const repo = createRepo(null);
    const result = await buildTurnInput(
      [userMsg("u1", "ask"), assistantMsg("a1", "reply"), metaMsg("m1"), userMsg("u2", "next")],
      createDeps(repo),
    );
    expect(result.modelMessages).toHaveLength(3);
    expect(result.modelMessages.every((m) => m.role === "user" || m.role === "assistant")).toBe(true);
  });

  it("TurnInput shape is just { modelMessages }", async () => {
    const result = await buildTurnInput([userMsg("u1", "x")], createDeps(createRepo(null)));
    expect(Object.keys(result)).toEqual(["modelMessages"]);
  });
});
