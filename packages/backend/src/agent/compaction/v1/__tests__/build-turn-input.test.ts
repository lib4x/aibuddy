/**
 * buildTurnInput unit tests (rolling read path — eager write / lagged read).
 *
 * Invariants:
 * 1. `pickReadAnchor` keeps the most-recent turns raw — `keepRawTurns` floor +
 *    `rawBudget` token ceiling; null when all completed turns fit raw / too few.
 * 2. Rolling summary (if any) renders as a head user-role ModelMessage (Task Context).
 * 3. Raw window = messages AFTER the selected summary's anchor (summarized turns dropped).
 * 4. No anchor / no ready summary → all non-meta messages raw, no Task Context.
 * 5. Dangling anchor (not in messages) → fall back to all-raw, never throws.
 * 6. meta messages are stripped from the prefix.
 */

import { describe, expect, it, vi } from "vitest";

import type { RollingSummary, ZapvolMessage } from "@zapvol/common";

import type { CompactionRepository } from "../../../../repositories/compaction-repository";
import { countKeptRawTurns, pickReadAnchor } from "../../read-window";
import type { CompactionDeps } from "../../types";
import { buildTurnInput } from "../build-turn-input";

// Task Context is a head user-role message whose rendered content opens with the
// `## Task Context` heading (see renderRollingSummary). Detect by that, not by role —
// the raw window also contains user messages.
function hasTaskContext(msgs: { content: unknown }[]): boolean {
  return msgs.some((m) => typeof m.content === "string" && m.content.includes("## Task Context"));
}

function userMsg(id: string, text: string): ZapvolMessage {
  return { id, role: "user", parts: [{ type: "text", text }] } as unknown as ZapvolMessage;
}
function assistantMsg(id: string, text: string): ZapvolMessage {
  return { id, role: "assistant", parts: [{ type: "text", text }] } as unknown as ZapvolMessage;
}
function metaMsg(id: string): ZapvolMessage {
  return { id, role: "meta", parts: [], metadata: { subtype: "compact_boundary" } } as unknown as ZapvolMessage;
}

// Pad a turn past the read budget so the lagged anchor engages in integration
// tests. The default test deps (100k window) → trigger=37000 → rawBudget≈9250
// tokens; ~12k tokens per padded message guarantees each turn exceeds it.
const FILLER = " lorem".repeat(8000); // ~48k chars ≈ 12k tokens
function bigUserMsg(id: string, marker: string): ZapvolMessage {
  return userMsg(id, marker + FILLER);
}
function bigAssistantMsg(id: string, marker: string): ZapvolMessage {
  return assistantMsg(id, marker + FILLER);
}

function summaryRow(assistantId: string, summary: string): RollingSummary {
  return {
    id: 1,
    taskId: "test-task",
    assistantId,
    payload: { summary, facts: [] },
    fallbackTier: "primary",
    inputTokens: null,
    outputTokens: null,
    cachedInputTokens: null,
    modelId: null,
    createdAt: new Date(),
  };
}

// `findSummaryAtOrBefore` is the method buildTurnInput now calls (the
// lagged-anchor read). It ignores the boundary arg and returns the fixture.
function createRepo(atOrBefore: RollingSummary | null): CompactionRepository {
  return {
    findLatestSummary: vi.fn().mockResolvedValue(atOrBefore),
    findSummaryAtOrBefore: vi.fn().mockResolvedValue(atOrBefore),
    findSummariesUpTo: vi.fn().mockResolvedValue(atOrBefore ? [atOrBefore] : []),
    findTurnMessages: vi.fn().mockResolvedValue(null),
    findPrevAssistantId: vi.fn().mockResolvedValue(null),
    commitSummary: vi.fn().mockResolvedValue({ summary: atOrBefore }),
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
    compactionModel: { id: "test-model", contextWindow: 200_000 },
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

describe("pickReadAnchor — count mode (no rawBudget)", () => {
  const opts = { keepRawTurns: 1 };

  it("0 completed turns (only a tail user msg) → null", () => {
    expect(pickReadAnchor([userMsg("u1", "x")], opts)).toBeNull();
  });

  it("1 completed turn → null (keep it raw, no summary)", () => {
    expect(pickReadAnchor([userMsg("u1", "x"), assistantMsg("a1", "r")], opts)).toBeNull();
  });

  it("2 completed turns → anchor at the 2nd-to-last assistant (most-recent stays raw)", () => {
    const msgs = [
      userMsg("u1", "x"),
      assistantMsg("a1", "r1"),
      userMsg("u2", "y"),
      assistantMsg("a2", "r2"),
      userMsg("u3", "tail"),
    ];
    expect(pickReadAnchor(msgs, opts)).toBe("a1");
  });

  it("keepRawTurns=2 → anchor two turns back", () => {
    const msgs = [assistantMsg("a1", "r1"), assistantMsg("a2", "r2"), assistantMsg("a3", "r3")];
    expect(pickReadAnchor(msgs, { keepRawTurns: 2 })).toBe("a1");
  });
});

describe("pickReadAnchor — budget mode (rawBudget set)", () => {
  // Three small completed turns + a tail.
  const msgs = [
    userMsg("u1", "a"),
    assistantMsg("a1", "r1"),
    userMsg("u2", "b"),
    assistantMsg("a2", "r2"),
    userMsg("u3", "c"),
    assistantMsg("a3", "r3"),
    userMsg("u4", "tail"),
  ];

  it("huge budget → every small turn fits raw → null (no summary)", () => {
    expect(pickReadAnchor(msgs, { keepRawTurns: 1, rawBudget: 10_000_000 })).toBeNull();
  });

  it("tiny budget → only the floor turn kept raw (anchor = 2nd-to-last)", () => {
    // Floor (keepRawTurns=1) keeps R_3; budget=1 stops any older turn → anchor=a2.
    expect(pickReadAnchor(msgs, { keepRawTurns: 1, rawBudget: 1 })).toBe("a2");
  });

  it("oversized newest turn over budget → floor still keeps it raw (anchor one turn back)", () => {
    const oversized = [
      userMsg("u1", "a"),
      assistantMsg("a1", "r1"),
      userMsg("u2", "b"),
      assistantMsg("a2", "r2"),
      bigUserMsg("u3", "huge"), // newest turn alone >> budget
      bigAssistantMsg("a3", "huge reply"),
      userMsg("u4", "tail"),
    ];
    // Newest turn exceeds budget but the floor keeps it; older small turns excluded.
    expect(pickReadAnchor(oversized, { keepRawTurns: 1, rawBudget: 500 })).toBe("a2");
  });
});

describe("countKeptRawTurns — shared selection core", () => {
  // index 0 = newest turn; tokens[k] reads oldest→newest, so flip the index.
  const fromTokens = (tokens: readonly number[]) => (i: number) => tokens[tokens.length - 1 - i];

  it("count mode (no budget) keeps exactly keepRawTurns", () => {
    expect(countKeptRawTurns(5, fromTokens([1, 1, 1, 1, 1]), { keepRawTurns: 1 })).toBe(1);
    expect(countKeptRawTurns(5, fromTokens([1, 1, 1, 1, 1]), { keepRawTurns: 2 })).toBe(2);
  });

  it("count mode caps at totalTurns when keepRawTurns exceeds it", () => {
    expect(countKeptRawTurns(2, fromTokens([1, 1]), { keepRawTurns: 5 })).toBe(2);
  });

  it("budget mode grows beyond the floor while turns fit", () => {
    // 4 turns of 100 each, floor 1, budget 250 → keep newest 1 (floor) then add
    // older while cumulative ≤ 250: 100, 200 fit; 300 busts → kept=2.
    expect(countKeptRawTurns(4, fromTokens([100, 100, 100, 100]), { keepRawTurns: 1, rawBudget: 250 })).toBe(2);
  });

  it("budget mode floor wins over an oversized newest turn", () => {
    // newest turn 9999 >> budget 500, floor=1 keeps it; older small turns excluded.
    expect(countKeptRawTurns(3, fromTokens([10, 10, 9999]), { keepRawTurns: 1, rawBudget: 500 })).toBe(1);
  });

  it("huge budget keeps every turn", () => {
    expect(countKeptRawTurns(4, fromTokens([1, 2, 3, 4]), { keepRawTurns: 1, rawBudget: 1_000_000 })).toBe(4);
  });
});

describe("buildTurnInput (rolling)", () => {
  it("no compactionRepo (isolated path) → no Task Context, all raw", async () => {
    const result = await buildTurnInput([userMsg("u1", "hi")], createDeps(undefined));
    expect(hasTaskContext(result.modelMessages)).toBe(false);
    expect(result.modelMessages).toHaveLength(1);
  });

  it("only 1 completed turn → no anchor, no repo call, all raw", async () => {
    const repo = createRepo(summaryRow("a1", "should-not-render"));
    const result = await buildTurnInput([userMsg("u1", "first ask"), assistantMsg("a1", "reply")], createDeps(repo));
    // Anchor null (keep the single completed turn raw) → repo not consulted.
    expect(repo.findSummaryAtOrBefore).not.toHaveBeenCalled();
    expect(hasTaskContext(result.modelMessages)).toBe(false);
    expect(result.modelMessages).toHaveLength(2);
  });

  // Turns are padded so they exceed rawBudget → the lagged anchor lands on a1.
  it("anchor resolved but no ready summary (lag / cold) → all raw, no Task Context", async () => {
    const repo = createRepo(null);
    const result = await buildTurnInput(
      [
        bigUserMsg("u1", "first ask"),
        bigAssistantMsg("a1", "first reply"),
        bigUserMsg("u2", "second ask"),
        bigAssistantMsg("a2", "second reply"),
        userMsg("u3", "tail"),
      ],
      createDeps(repo),
    );
    expect(repo.findSummaryAtOrBefore).toHaveBeenCalledWith("test-task", "a1");
    expect(hasTaskContext(result.modelMessages)).toBe(false);
    expect(result.modelMessages).toHaveLength(5);
  });

  it("rolling summary present → Task Context user msg + raw window after the lagged anchor", async () => {
    const repo = createRepo(summaryRow("a1", "1. Intent: prior work\n2. Files: /src/x.ts"));
    const result = await buildTurnInput(
      [
        bigUserMsg("u1", "first ask"), // covered by Σ@a1 → dropped
        bigAssistantMsg("a1", "first reply"), // = anchor → dropped
        bigUserMsg("u2", "second ask"), // raw window
        bigAssistantMsg("a2", "second reply"), // most-recent turn → raw (kept by floor)
        userMsg("u3", "tail"),
      ],
      createDeps(repo),
    );

    // Lagged read: anchor is the 2nd-to-last assistant (a1), NOT the latest (a2).
    expect(repo.findSummaryAtOrBefore).toHaveBeenCalledWith("test-task", "a1");

    expect(result.modelMessages[0].role).toBe("user");
    expect(result.modelMessages[0].content).toContain("## Task Context");
    expect(result.modelMessages[0].content).toContain("/src/x.ts");

    const convo = result.modelMessages.slice(1);
    const texts = convo.map((m) => (typeof m.content === "string" ? m.content : JSON.stringify(m.content)));
    expect(texts.some((t) => t.includes("second ask"))).toBe(true);
    expect(texts.some((t) => t.includes("second reply"))).toBe(true); // most-recent turn stays raw
    expect(texts.some((t) => t.includes("tail"))).toBe(true);
    // Summarized turn (through a1) must NOT appear in the raw window.
    expect(texts.some((t) => t.includes("first ask"))).toBe(false);
    expect(texts.some((t) => t.includes("first reply"))).toBe(false);
  });

  it("dangling anchor (summary anchor not in messages) → fall back to all-raw, no throw", async () => {
    const repo = createRepo(summaryRow("a-missing", "summary"));
    const result = await buildTurnInput(
      [
        bigUserMsg("u1", "ask one"),
        bigAssistantMsg("a1", "reply one"),
        bigUserMsg("u2", "ask two"),
        bigAssistantMsg("a2", "reply two"),
        userMsg("u3", "tail"),
      ],
      createDeps(repo),
    );
    // Anchor absent in messages → window = all non-meta. The summary still renders.
    expect(result.modelMessages[0].role).toBe("user");
    expect(result.modelMessages[0].content).toContain("## Task Context");
    const convo = result.modelMessages.slice(1); // drop the Task Context prefix
    const texts = convo.map((m) => (typeof m.content === "string" ? m.content : JSON.stringify(m.content)));
    expect(texts.some((t) => t.includes("ask one"))).toBe(true);
    expect(texts.some((t) => t.includes("reply one"))).toBe(true);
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
