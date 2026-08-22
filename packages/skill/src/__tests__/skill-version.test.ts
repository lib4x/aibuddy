import { describe, expect, it } from "vitest";

import { nextSkillVersion } from "../skill-registry";

describe("nextSkillVersion", () => {
  it("starts a brand-new skill at 1", () => {
    expect(nextSkillVersion(null)).toBe("1");
  });

  it("increments the stored integer revision", () => {
    expect(nextSkillVersion("1")).toBe("2");
    expect(nextSkillVersion("41")).toBe("42");
  });

  it("tolerates surrounding whitespace", () => {
    expect(nextSkillVersion(" 7\n")).toBe("8");
  });

  it("restarts at 1 when the prior value is not a number", () => {
    expect(nextSkillVersion("abc")).toBe("1");
  });
});
