import type { UIMessage } from "ai";
import { describe, expect, it } from "vitest";

import { K_RECENT_ROUNDS_RAW } from "../config";
import { collectRounds, findCrEntry, isRoundInCr, isRoundProtected } from "../tiers/round";
import type { CrEntry } from "../types";

function userMsg(text = "q"): UIMessage {
  return { id: `u-${text}`, role: "user", parts: [{ type: "text", text }] } as UIMessage;
}

function assistantMsg(text = "a"): UIMessage {
  return { id: `a-${text}`, role: "assistant", parts: [{ type: "text", text }] } as UIMessage;
}

function makeCrEntry(first: number, last: number, id = `cr_${first}_${last}`): CrEntry {
  return {
    id,
    roundRange: { first, last },
    summaryMessage: { id: `sum-${id}`, role: "user", parts: [{ type: "text", text: "sum" }] } as UIMessage,
    offloadPath: `/offload/${id}.json`,
  };
}

describe("collectRounds — UIMessage 折叠为 RoundView[]", () => {
  it("空数组 → 空 rounds", () => {
    expect(collectRounds([])).toEqual([]);
  });

  it("规整 alternation [user, assistant, user, assistant] → 2 rounds", () => {
    const msgs = [userMsg("q1"), assistantMsg("a1"), userMsg("q2"), assistantMsg("a2")];
    const rounds = collectRounds(msgs);

    expect(rounds).toHaveLength(2);
    expect(rounds[0].index).toBe(0);
    expect(rounds[0].userMsg).toBe(msgs[0]);
    expect(rounds[0].assistantMsg).toBe(msgs[1]);
    expect(rounds[1].index).toBe(1);
    expect(rounds[1].assistantMsg).toBe(msgs[3]);
  });

  it("尾部 user 无 assistant → 最后 round.assistantMsg = null（in-progress）", () => {
    const msgs = [userMsg("q1"), assistantMsg("a1"), userMsg("q2")];
    const rounds = collectRounds(msgs);

    expect(rounds).toHaveLength(2);
    expect(rounds[1].userMsg).toBe(msgs[2]);
    expect(rounds[1].assistantMsg).toBeNull();
  });

  it("仅一条 user → 1 round, assistantMsg=null", () => {
    const msgs = [userMsg("q1")];
    const rounds = collectRounds(msgs);

    expect(rounds).toHaveLength(1);
    expect(rounds[0].assistantMsg).toBeNull();
  });

  it("结构破坏（开头是 assistant）→ 提前停，返回空", () => {
    const msgs = [assistantMsg("a1"), userMsg("q1")];
    const rounds = collectRounds(msgs);

    expect(rounds).toEqual([]);
  });

  it("totalTokens = userMsg + assistantMsg 估算", () => {
    const msgs = [userMsg("hello world"), assistantMsg("response back")];
    const rounds = collectRounds(msgs);

    expect(rounds[0].totalTokens).toBeGreaterThan(0);
  });

  it("totalTokens 不含 null assistant", () => {
    const msgs = [userMsg("only user")];
    const rounds = collectRounds(msgs);

    expect(rounds[0].totalTokens).toBeGreaterThan(0);
    // 仅 user 计入
  });
});

describe("findCrEntry / isRoundInCr — Cr entry 查找", () => {
  it("空 Cr → undefined / false", () => {
    const cr = new Set<CrEntry>();
    expect(findCrEntry(0, cr)).toBeUndefined();
    expect(isRoundInCr(0, cr)).toBe(false);
  });

  it("单 entry first=last=3，命中 idx=3", () => {
    const cr = new Set([makeCrEntry(3, 3)]);
    expect(findCrEntry(3, cr)?.id).toBe("cr_3_3");
    expect(isRoundInCr(3, cr)).toBe(true);
  });

  it("idx 在 first 之外 → 不命中", () => {
    const cr = new Set([makeCrEntry(3, 3)]);
    expect(findCrEntry(2, cr)).toBeUndefined();
    expect(findCrEntry(4, cr)).toBeUndefined();
    expect(isRoundInCr(2, cr)).toBe(false);
    expect(isRoundInCr(4, cr)).toBe(false);
  });

  it("range entry first=2 last=5，命中 idx 2/3/4/5，不命中 1/6", () => {
    const cr = new Set([makeCrEntry(2, 5)]);
    for (const i of [2, 3, 4, 5]) {
      expect(isRoundInCr(i, cr)).toBe(true);
    }
    for (const i of [1, 6]) {
      expect(isRoundInCr(i, cr)).toBe(false);
    }
  });

  it("多 entries 互斥（不重叠）→ 各自命中", () => {
    const cr = new Set([makeCrEntry(1, 1), makeCrEntry(3, 4)]);
    expect(findCrEntry(1, cr)?.id).toBe("cr_1_1");
    expect(findCrEntry(3, cr)?.id).toBe("cr_3_4");
    expect(findCrEntry(2, cr)).toBeUndefined();
  });
});

describe("isRoundProtected — K_RECENT 保护判定", () => {
  it("最新 K 个 idx → true（idx >= total - K）", () => {
    // 5 rounds：最后 K_RECENT_ROUNDS_RAW 个 idx 受保护
    const total = 5;
    for (let i = total - K_RECENT_ROUNDS_RAW; i < total; i++) {
      expect(isRoundProtected(i, total)).toBe(true);
    }
  });

  it("非保护区 idx → false", () => {
    const total = 5;
    for (let i = 0; i < total - K_RECENT_ROUNDS_RAW; i++) {
      expect(isRoundProtected(i, total)).toBe(false);
    }
  });

  it("等价于 idx >= total - K_RECENT_ROUNDS_RAW", () => {
    for (const total of [3, 5, 10, 100]) {
      const cutoff = total - K_RECENT_ROUNDS_RAW;
      for (let i = 0; i < total; i++) {
        expect(isRoundProtected(i, total)).toBe(i >= cutoff);
      }
    }
  });

  it("total <= K_RECENT_ROUNDS_RAW → 全部受保护（cutoff 为 0 或负）", () => {
    // 1 round + K>=1 → cutoff<=0，所有 idx >=0 都 ≥ cutoff → 全保护
    expect(isRoundProtected(0, 1)).toBe(true);
  });
});
