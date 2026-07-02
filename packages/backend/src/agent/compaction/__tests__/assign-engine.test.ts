import { describe, expect, it } from "vitest";

import { pickCompactionEngine } from "../assign-engine";

describe("pickCompactionEngine", () => {
  it("uses the explicit value when given", () => {
    expect(pickCompactionEngine({ explicit: "v3" })).toBe("v3");
    expect(pickCompactionEngine({ explicit: "rolling" })).toBe("rolling");
  });

  it("defaults to rolling when no explicit value (v3 is opt-in, no auto-rollout)", () => {
    expect(pickCompactionEngine({})).toBe("rolling");
    expect(pickCompactionEngine({ explicit: null })).toBe("rolling");
    expect(pickCompactionEngine({ explicit: undefined })).toBe("rolling");
  });
});
