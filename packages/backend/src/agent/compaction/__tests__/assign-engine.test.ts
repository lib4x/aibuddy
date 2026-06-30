import { describe, expect, it } from "vitest";

import { pickCompactionEngine } from "../assign-engine";

describe("pickCompactionEngine", () => {
  it("explicit override wins, regardless of rollout", () => {
    expect(pickCompactionEngine({ explicit: "segmented", rolloutPct: 0 })).toBe("segmented");
    expect(pickCompactionEngine({ explicit: "rolling", rolloutPct: 100 })).toBe("rolling");
  });

  it("defaults to rolling when rollout is 0 / negative / non-finite (prod-safe)", () => {
    expect(pickCompactionEngine({ rolloutPct: 0, draw: 0 })).toBe("rolling");
    expect(pickCompactionEngine({ rolloutPct: -5, draw: 0 })).toBe("rolling");
    expect(pickCompactionEngine({ rolloutPct: Number.NaN, draw: 0 })).toBe("rolling");
  });

  it("100%+ sends everything to segmented", () => {
    expect(pickCompactionEngine({ rolloutPct: 100, draw: 0.99 })).toBe("segmented");
    expect(pickCompactionEngine({ rolloutPct: 150, draw: 0.99 })).toBe("segmented");
  });

  it("draw below the threshold → segmented; at/above → rolling (pct=30)", () => {
    expect(pickCompactionEngine({ rolloutPct: 30, draw: 0.0 })).toBe("segmented");
    expect(pickCompactionEngine({ rolloutPct: 30, draw: 0.299 })).toBe("segmented");
    expect(pickCompactionEngine({ rolloutPct: 30, draw: 0.3 })).toBe("rolling");
    expect(pickCompactionEngine({ rolloutPct: 30, draw: 0.9 })).toBe("rolling");
  });
});
