import { describe, expect, it } from "vitest";

import { skillMetaPatchSchema } from "@aibuddy/common";

import { parseSkillFromRaw, updateSkillFrontmatter } from "../skill-parser";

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

describe("user-facing skill metadata", () => {
  it("accepts 3–5 use cases per language and rejects incomplete groups", () => {
    for (const count of [3, 4, 5])
      expect(
        skillMetaPatchSchema.safeParse({ examplePrompts: Array.from({ length: count }, (_, i) => `Task ${i}`) })
          .success,
      ).toBe(true);
    for (const count of [1, 2, 6])
      expect(
        skillMetaPatchSchema.safeParse({ examplePromptsZh: Array.from({ length: count }, (_, i) => `案例 ${i}`) })
          .success,
      ).toBe(false);
    expect(skillMetaPatchSchema.safeParse({ examplePromptsZh: [] }).success).toBe(true);
  });
  it("round-trips localized copy without changing agent instructions or body", () => {
    const raw =
      "---\nname: demo\ndescription: Trigger on document review\nallowed-tools: read_file\ncustom_key: keep\n---\n# Execution instructions\nDo not alter this body.\n";
    const updated = updateSkillFrontmatter(raw, {
      displayName: "Review",
      displayNameZh: "文档审阅",
      summary: "Review a document",
      summaryZh: "检查文档结构与表达",
      publisher: "Aibuddy",
      examplePromptsZh: [" 检查这份文档 "],
      updatedAt: "2026-10-13T10:00:00.000Z",
    });
    const result = parseSkillFromRaw("demo", updated, "system");
    if ("reason" in result) throw new Error(result.reason);
    expect(result.meta).toMatchObject({
      name: "demo",
      description: "Trigger on document review",
      displayNameZh: "文档审阅",
      summaryZh: "检查文档结构与表达",
      publisher: "Aibuddy",
      examplePromptsZh: ["检查这份文档"],
      updatedAt: "2026-10-13T10:00:00.000Z",
      allowedTools: ["read_file"],
    });
    expect(updated).toContain("custom_key: keep");
    expect(updated).toContain("# Execution instructions\nDo not alter this body.");
  });

  it("clears empty display fields while retaining omitted fields", () => {
    const raw =
      "---\nname: demo\ndescription: d\nsummary: Keep me\ndisplay_name_zh: 删除\nexample_prompts_zh: [删除]\n---\nbody";
    const result = parseSkillFromRaw(
      "demo",
      updateSkillFrontmatter(raw, { displayNameZh: " ", examplePromptsZh: [] }),
      "system",
    );
    if ("reason" in result) throw new Error(result.reason);
    expect(result.meta.summary).toBe("Keep me");
    expect(result.meta.displayNameZh).toBeUndefined();
    expect(result.meta.examplePromptsZh).toBeUndefined();
  });

  it("keeps legacy metadata optional and rejects malformed display values", () => {
    const legacy = metaOf("");
    expect(legacy.displayName).toBeUndefined();
    expect(legacy.updatedAt).toBeUndefined();
    const malformed = metaOf("display_name: [wrong]\nsummary: 123\nupdated_at: yesterday\n");
    expect(malformed.displayName).toBeUndefined();
    expect(malformed.summary).toBeUndefined();
    expect(malformed.updatedAt).toBeUndefined();
  });
});
