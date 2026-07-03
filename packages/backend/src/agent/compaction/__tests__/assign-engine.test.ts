import { afterEach, describe, expect, it } from "vitest";

import { pickCompactionEngine } from "../assign-engine";

describe("pickCompactionEngine", () => {
  afterEach(() => {
    delete process.env.COMPACTION_ENGINE;
  });

  it("uses the explicit value when given", () => {
    expect(pickCompactionEngine({ explicit: "part" })).toBe("part");
    expect(pickCompactionEngine({ explicit: "turn" })).toBe("turn");
  });

  it("explicit wins over the env override", () => {
    process.env.COMPACTION_ENGINE = "turn";
    expect(pickCompactionEngine({ explicit: "part" })).toBe("part");
  });

  it("falls back to the COMPACTION_ENGINE env when no explicit value", () => {
    process.env.COMPACTION_ENGINE = "part";
    expect(pickCompactionEngine({})).toBe("part");
    expect(pickCompactionEngine({ explicit: null })).toBe("part");
  });

  it("ignores an invalid env value (fails open to default)", () => {
    process.env.COMPACTION_ENGINE = "bogus";
    expect(pickCompactionEngine({})).toBe("turn");
  });

  it("defaults to turn when neither explicit nor env is set (part is opt-in, no auto-rollout)", () => {
    expect(pickCompactionEngine({})).toBe("turn");
    expect(pickCompactionEngine({ explicit: null })).toBe("turn");
    expect(pickCompactionEngine({ explicit: undefined })).toBe("turn");
  });
});
