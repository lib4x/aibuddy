import { describe, expect, it } from "vitest";

import { K_RECENT_ROUNDS_RAW } from "../config";
import { isRoundProtected } from "../orchestrator";

describe("isRoundProtected — K_RECENT 保护判定", () => {
  it("最新 K 个 idx → true（idx >= total - K）", () => {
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

  it("total <= K_RECENT_ROUNDS_RAW → 全部受保护(cutoff 为 0 或负)", () => {
    expect(isRoundProtected(0, 1)).toBe(true);
  });
});
