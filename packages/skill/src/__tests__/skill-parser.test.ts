import { describe, expect, it } from "vitest";

import { parseSkillFromRaw } from "../skill-parser";

function metaOf(frontmatter: string) {
  const raw = `---\nname: demo\ndescription: a demo skill\n${frontmatter}---\nbody`;
  const r = parseSkillFromRaw("demo", raw, "system");
  if ("reason" in r) throw new Error(r.reason);
  return r.meta;
}

describe("parseSkillFromRaw version (frontmatter, opt-in)", () => {
  it("reads the author-declared version verbatim", () => {
    expect(metaOf("version: 1.4.2\n").version).toBe("1.4.2");
  });

  it("is undefined when frontmatter omits version", () => {
    expect(metaOf("").version).toBeUndefined();
  });

  it("coerces a YAML number to a string", () => {
    expect(metaOf("version: 3\n").version).toBe("3");
  });

  it("does not change when only the body changes (author owns the bump)", () => {
    const a = parseSkillFromRaw("demo", `---\nname: demo\ndescription: d\nversion: 1\n---\nbody A`, "system");
    const b = parseSkillFromRaw("demo", `---\nname: demo\ndescription: d\nversion: 1\n---\nbody B`, "system");
    if ("reason" in a || "reason" in b) throw new Error("parse failed");
    expect(a.meta.version).toBe("1");
    expect(b.meta.version).toBe("1");
  });

  it("caps an over-long version to keep the prompt tag compact", () => {
    // Non-numeric so YAML keeps it a string (a 50-digit value would be numberified).
    expect(metaOf(`version: ${"v".repeat(50)}\n`).version).toHaveLength(32);
  });
});
