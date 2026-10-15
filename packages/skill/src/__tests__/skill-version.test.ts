import { describe, expect, it } from "vitest";

import { parseSkillFromRaw } from "../skill-parser";
import { nextSkillVersion, skillRegistry } from "../skill-registry";
import type { SkillStorage } from "../skill-storage";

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

it("records content update time on versioned writes without changing agent instructions", async () => {
  const saved = new Map<string, string>();
  const storage: SkillStorage = {
    listSkills: async () => [],
    readFile: async (_scope, _name, path) => saved.get(path) ?? null,
    readTree: async () => [],
    writeSkill: async (_scope, _name, files) => {
      for (const file of files) saved.set(file.relPath, file.content);
    },
    deleteSkill: async () => {},
    skillExists: async () => true,
  };
  skillRegistry.configure({ storage });
  const before = Date.now();
  const version = await skillRegistry.writeSkillWithVersion({ kind: "system" }, "demo", [
    { relPath: "SKILL.md", content: "---\nname: demo\ndescription: Agent trigger\n---\nBody" },
  ]);
  const result = parseSkillFromRaw("demo", saved.get("SKILL.md")!, "system");
  if ("reason" in result) throw new Error(result.reason);
  expect(result.meta.description).toBe("Agent trigger");
  expect(Date.parse(result.meta.updatedAt!)).toBeGreaterThanOrEqual(before);
  expect(Date.parse(result.meta.updatedAt!)).toBeLessThanOrEqual(Date.now());
  expect(version).toBe("1");
  expect(saved.get(".version")).toBe("1");
});
