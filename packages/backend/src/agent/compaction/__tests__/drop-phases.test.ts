/**
 * dropTools Phase 5a/5b behavior tests.
 *
 * Hard invariants:
 *   1. `protectedRecentN = undefined` → legacy single-pass behavior (all candidates).
 *   2. `protectedRecentN = N` → Phase 5a candidates exclude last N; if still over
 *      trigger → Phase 5b drops the protected N (last resort, breached = true).
 *   3. Audit events are recorded when `deps.compactionAuditRepo` is wired.
 *   4. Audit failure does NOT abort the drop pass (best-effort observer).
 */

import { describe, expect, it } from "vitest";

import type { NewCompactionEvent } from "@zapvol/common";

import { dropTools } from "../tool/drop";
import type { CompactionAuditRepository } from "../../../repositories/compaction-audit-repository";
import type { CompactionDeps, ToolPrecompactState } from "../types";

// ---------------------------------------------------------------------------
// Test fixtures
// ---------------------------------------------------------------------------

function createDeps(opts: { auditRepo?: CompactionAuditRepository } = {}): CompactionDeps {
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
    compactionAuditRepo: opts.auditRepo,
  };
}

function createState(): ToolPrecompactState {
  return { appliedByCallId: new Map(), pendingByCallId: new Map(), savedTokens: 0 };
}

/** Build an assistant message with N tool parts, each ~`dataSize` chars. */
function assistantWithTools(toolCount: number, dataSize: number) {
  const parts = [];
  for (let i = 0; i < toolCount; i++) {
    parts.push({
      type: "tool-test_tool",
      toolCallId: `tc_${i}`,
      toolName: "test_tool",
      state: "output-available",
      input: { data: "x".repeat(dataSize) },
      output: "y".repeat(dataSize),
    });
  }
  return { id: "asst_1", role: "assistant" as const, parts };
}

function createAuditRecorder(): {
  events: Array<{ taskId: string; event: NewCompactionEvent }>;
  repo: CompactionAuditRepository;
} {
  const events: Array<{ taskId: string; event: NewCompactionEvent }> = [];
  const repo: CompactionAuditRepository = {
    async recordEvent(taskId, event) {
      events.push({ taskId, event });
    },
    async findEventsByTask() {
      return [];
    },
    async findEventsByPhase() {
      return [];
    },
  };
  return { events, repo };
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe("dropTools — Phase 5a/5b split + audit", () => {
  it("protectedRecentN=undefined → legacy single-pass behavior, breached=false", async () => {
    const messages = [assistantWithTools(8, 10_000)] as never;
    const state = createState();
    const deps = createDeps();

    const { droppedCount, breached } = await dropTools(messages, deps, state, 100_000, 10_000);

    expect(droppedCount).toBeGreaterThan(0);
    expect(breached).toBe(false); // legacy path never sets breached
  });

  it("protectedRecentN=5 with 8 tools → Phase 5a drops at most 3, last 5 protected", async () => {
    // 8 tools × ~20K chars each (≈5K tokens) = ~40K tokens total.
    // trigger = 30K → need to drop 10K → roughly 2 tools.
    const messages = [assistantWithTools(8, 20_000)] as never;
    const state = createState();
    const deps = createDeps();

    const { droppedCount, droppedToolCallIds, breached } = await dropTools(
      messages,
      deps,
      state,
      40_000,
      30_000,
      { protectedRecentN: 5 },
    );

    expect(droppedCount).toBeGreaterThan(0);
    expect(droppedCount).toBeLessThanOrEqual(3); // only 3 are unprotected
    expect(breached).toBe(false);
    // Dropped ids must all be from the FIRST 3 (oldest); last 5 stay raw.
    for (const id of droppedToolCallIds) {
      const idx = parseInt(id.replace("tc_", ""), 10);
      expect(idx).toBeLessThan(3);
    }
  });

  it("Phase 5a insufficient → Phase 5b breaches protected, breached=true", async () => {
    // 6 tools × ~50K chars (≈12K tokens each) = ~72K total.
    // trigger = 30K, protectedN = 5. Phase 5a has only 1 candidate (tc_0) →
    // dropping it saves ~12K, still ~60K. 5b breaches the protected 5.
    const messages = [assistantWithTools(6, 50_000)] as never;
    const state = createState();
    const deps = createDeps();

    const { droppedCount, breached } = await dropTools(messages, deps, state, 72_000, 30_000, {
      protectedRecentN: 5,
    });

    expect(droppedCount).toBeGreaterThan(1); // must breach into protected
    expect(breached).toBe(true);
  });

  it("audit repo: receives one event per dropped tool, with correct phase tag", async () => {
    const { events, repo } = createAuditRecorder();
    const messages = [assistantWithTools(8, 20_000)] as never;
    const state = createState();
    const deps = createDeps({ auditRepo: repo });

    await dropTools(messages, deps, state, 40_000, 30_000, { protectedRecentN: 5 });

    expect(events.length).toBeGreaterThan(0);
    // protectedN > 0 + no breach → all events are phase5a_drop.
    for (const { taskId, event } of events) {
      expect(taskId).toBe("test-task");
      expect(event.phase).toBe("phase5a_drop");
      expect(event.toolName).toBe("test_tool");
      expect(event.offloadRef).toMatch(/^mock-store:\/\/tc_/);
    }
  });

  it("audit: 5b breach events tagged phase5b_breach", async () => {
    const { events, repo } = createAuditRecorder();
    const messages = [assistantWithTools(6, 50_000)] as never;
    const state = createState();
    const deps = createDeps({ auditRepo: repo });

    await dropTools(messages, deps, state, 72_000, 30_000, { protectedRecentN: 5 });

    const phase5a = events.filter((e) => e.event.phase === "phase5a_drop");
    const phase5b = events.filter((e) => e.event.phase === "phase5b_breach");

    expect(phase5a.length).toBeGreaterThan(0);
    expect(phase5b.length).toBeGreaterThan(0);
  });

  it("audit failure does NOT abort drop (best-effort observer)", async () => {
    let warnCount = 0;
    const messages = [assistantWithTools(4, 30_000)] as never;
    const state = createState();
    const deps: CompactionDeps = {
      ...createDeps(),
      compactionAuditRepo: {
        async recordEvent() {
          throw new Error("audit write failed");
        },
        async findEventsByTask() {
          return [];
        },
        async findEventsByPhase() {
          return [];
        },
      },
      logger: {
        debug() {},
        info() {},
        warn() {
          warnCount += 1;
        },
        error() {},
        child() {
          return this;
        },
      },
    };

    const { droppedCount } = await dropTools(messages, deps, state, 100_000, 10_000, {
      protectedRecentN: 2,
    });

    expect(droppedCount).toBeGreaterThan(0); // drop still happened
    expect(warnCount).toBeGreaterThan(0); // and the audit failure was logged
  });
});
