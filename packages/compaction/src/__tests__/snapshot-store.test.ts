/**
 * snapshot store: content-addressed cache of every reduction (part:* + summary:*), with a
 * durable-repo seam and an in-memory fallback. Guards: put/get, monotonic overwrite (escalation),
 * parts()/latestSummary() projections, load() warming, and the no-repo in-memory path.
 */

import { describe, expect, it } from "vitest";

import type { SnapshotRepository } from "../compaction-repository";
import type { UIPart } from "../part-message";
import {
  ANCHOR_KEY,
  createSnapshotStore,
  summaryKey,
  type PartSnapshot,
  type SnapshotEntry,
  type SummarySnapshot,
} from "../snapshot/snapshot-store";

const part = (text: string): UIPart => ({ type: "text", text }) as unknown as UIPart;

const partSnap = (method: PartSnapshot["method"], text: string, reduced = 10): PartSnapshot => ({
  kind: "part",
  method,
  part: part(text),
  rawTokens: 1000,
  reducedTokens: reduced,
});

const summarySnap = (coverage: string, seq: number, prevKey: string | null): SummarySnapshot => ({
  kind: "summary",
  content: `summary through ${coverage}`,
  coverage,
  prevKey,
  seq,
  reducedTokens: 500,
});

/** Map-backed fake repo to exercise the durable seam. */
function fakeRepo(): SnapshotRepository & { rows: Map<string, SnapshotEntry> } {
  const rows = new Map<string, SnapshotEntry>();
  return {
    rows,
    async list() {
      return [...rows].map(([key, entry]) => ({ key, entry }));
    },
    async put(_taskId, key, entry) {
      rows.set(key, entry);
    },
    async putMany(_taskId, writes) {
      for (const { key, entry } of writes) rows.set(key, entry);
    },
  };
}

describe("snapshot store — part entries", () => {
  it("put then get by addressKey", async () => {
    const s = createSnapshotStore({ taskId: "t1" });
    await s.put("t:tc_1", partSnap("llm", "compacted"));
    expect(s.get("t:tc_1")).toMatchObject({ kind: "part", method: "llm" });
  });

  it("monotonic overwrite: trim → drop escalation keeps only the latest form", async () => {
    const s = createSnapshotStore({ taskId: "t1" });
    await s.put("t:tc_1", partSnap("trim", "top-5"));
    await s.put("t:tc_1", partSnap("drop", "[dropped]", 2));
    const got = s.get("t:tc_1") as PartSnapshot;
    expect(got.method).toBe("drop");
    expect(got.reducedTokens).toBe(2);
  });

  it("stores all methods uniformly (trim / llm / drop)", async () => {
    const s = createSnapshotStore({ taskId: "t1" });
    await s.put("c:h1", partSnap("trim", "a"));
    await s.put("t:tc_2", partSnap("llm", "b"));
    await s.put("e:3:0", partSnap("drop", "c"));
    expect([...s.parts().keys()].sort()).toEqual(["c:h1", "e:3:0", "t:tc_2"]);
    expect([...s.parts().values()].map((p) => p.method).sort()).toEqual(["drop", "llm", "trim"]);
  });
});

describe("snapshot store — advancing summary chain", () => {
  it("latestSummary returns the highest-seq generation", async () => {
    const s = createSnapshotStore({ taskId: "t1" });
    await s.put(summaryKey("t:tc_5"), summarySnap("t:tc_5", 0, null));
    await s.put(summaryKey("t:tc_9"), summarySnap("t:tc_9", 1, summaryKey("t:tc_5")));
    const latest = s.latestSummary();
    expect(latest?.seq).toBe(1);
    expect(latest?.coverage).toBe("t:tc_9");
    expect(latest?.prevKey).toBe(summaryKey("t:tc_5"));
  });

  it("parts() excludes summary entries; latestSummary() excludes part entries", async () => {
    const s = createSnapshotStore({ taskId: "t1" });
    await s.put("t:tc_1", partSnap("llm", "x"));
    await s.put(summaryKey("t:tc_1"), summarySnap("t:tc_1", 0, null));
    expect([...s.parts().keys()]).toEqual(["t:tc_1"]);
    expect(s.latestSummary()?.seq).toBe(0);
  });

  it("no summary yet → latestSummary undefined", () => {
    const s = createSnapshotStore({ taskId: "t1" });
    expect(s.latestSummary()).toBeUndefined();
  });
});

describe("snapshot store — anchor entry (cross-turn)", () => {
  it("stores + reloads the anchor; excluded from parts() and latestSummary()", async () => {
    const repo = fakeRepo();
    const s = createSnapshotStore({ taskId: "t1", repo });
    const anchor = { kind: "anchor", prevRealTokens: 120_000 } as const;
    await s.put(ANCHOR_KEY, anchor);
    await s.put("t:tc_1", partSnap("llm", "x"));
    await s.put(summaryKey("t:tc_1"), summarySnap("t:tc_1", 0, null));

    expect(s.get(ANCHOR_KEY)).toEqual(anchor);
    expect([...s.parts().keys()]).toEqual(["t:tc_1"]); // anchor not a part
    expect(s.latestSummary()?.seq).toBe(0); // anchor not a summary

    const fresh = createSnapshotStore({ taskId: "t1", repo });
    await fresh.load();
    expect(fresh.get(ANCHOR_KEY)).toEqual(anchor); // survives resume
  });
});

describe("snapshot store — durability seam", () => {
  it("put persists through the repo", async () => {
    const repo = fakeRepo();
    const s = createSnapshotStore({ taskId: "t1", repo });
    await s.put("t:tc_1", partSnap("llm", "x"));
    expect(repo.rows.get("t:tc_1")).toMatchObject({ kind: "part", method: "llm" });
  });

  it("does not expose an entry when durable put fails", async () => {
    const repo: SnapshotRepository = {
      async list() {
        return [];
      },
      async put() {
        throw new Error("database unavailable");
      },
      async putMany() {
        throw new Error("database unavailable");
      },
    };
    const s = createSnapshotStore({ taskId: "t1", repo });
    await expect(s.put("t:tc_1", partSnap("llm", "x"))).rejects.toThrow("database unavailable");
    expect(s.get("t:tc_1")).toBeUndefined();
    expect(s.parts().size).toBe(0);
  });

  it("persists a batch once and updates the cache only after success", async () => {
    const rows = new Map<string, SnapshotEntry>();
    let calls = 0;
    const repo: SnapshotRepository = {
      async list() {
        return [];
      },
      async put() {
        throw new Error("single put should not run");
      },
      async putMany(_taskId, writes) {
        calls += 1;
        for (const { key, entry } of writes) rows.set(key, entry);
      },
    };
    const s = createSnapshotStore({ taskId: "t1", repo });
    await s.putMany([
      { key: "t:tc_1", entry: partSnap("trim", "a") },
      { key: "t:tc_2", entry: partSnap("llm", "b") },
    ]);
    expect(calls).toBe(1);
    expect(rows.size).toBe(2);
    expect(s.parts().size).toBe(2);
  });

  it("load() warms the cache from the repo (resume)", async () => {
    const repo = fakeRepo();
    await repo.put("t1", "t:tc_1", partSnap("llm", "x"));
    await repo.put("t1", summaryKey("t:tc_1"), summarySnap("t:tc_1", 0, null));

    const fresh = createSnapshotStore({ taskId: "t1", repo });
    expect(fresh.get("t:tc_1")).toBeUndefined(); // not loaded yet
    await fresh.load();
    expect(fresh.get("t:tc_1")).toMatchObject({ method: "llm" });
    expect(fresh.latestSummary()?.coverage).toBe("t:tc_1");
  });

  it("no repo → in-memory: put caches, load is a no-op, nothing persists across stores", async () => {
    const a = createSnapshotStore({ taskId: "t1" });
    await a.put("t:tc_1", partSnap("llm", "x"));
    expect(a.get("t:tc_1")).toBeDefined();
    await a.load(); // no-op, must not clear
    expect(a.get("t:tc_1")).toBeDefined();

    const b = createSnapshotStore({ taskId: "t1" });
    await b.load();
    expect(b.get("t:tc_1")).toBeUndefined(); // separate in-memory store
  });
});
