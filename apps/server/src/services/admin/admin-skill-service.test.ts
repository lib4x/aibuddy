import assert from "node:assert/strict";
import { test } from "node:test";

import type { FileStorage, SkillRepository } from "@aibuddy/core";
import { parseSkillFromRaw, skillRegistry } from "@aibuddy/skill";

import { createAdminSkillService } from "./admin-skill-service";

test("metadata edits retain original frontmatter and supporting file contents", async (t) => {
  const original = "---\nname: demo\ndescription: Agent trigger\ncustom_key: preserve\n---\n# Body\n";
  let written = original;
  t.mock.method(skillRegistry, "readTree", async () => [
    { name: "SKILL.md", path: "SKILL.md", type: "file" },
    { name: "reference.md", path: "reference.md", type: "file" },
  ]);
  t.mock.method(skillRegistry, "readRawFile", async (_scope: unknown, _name: string, path: string) =>
    path === "SKILL.md" ? original : "",
  );
  t.mock.method(skillRegistry, "readFile", async () => ({ content: "# Body\n", path: "SKILL.md" }));
  t.mock.method(
    skillRegistry,
    "writeSkillWithVersion",
    async (_scope: unknown, _name: string, files: Array<{ relPath: string; content: string }>) => {
      written = files.find((file) => file.relPath === "SKILL.md")!.content;
      assert.equal(files.find((file) => file.relPath === "reference.md")?.content, "");
      const parsed = parseSkillFromRaw("demo", written, "system");
      assert.ok(!("reason" in parsed));
      return "2";
    },
  );
  t.mock.method(skillRegistry, "invalidate", async () => {});
  t.mock.method(skillRegistry, "listMetas", async () => {
    const parsed = parseSkillFromRaw("demo", written, "system");
    if ("reason" in parsed) throw new Error(parsed.reason);
    return [parsed.meta];
  });
  const repo = { listSystemSkillRecords: async () => [] } as unknown as SkillRepository;
  const service = createAdminSkillService(repo, {} as FileStorage);
  const result = await service.updateSystemSkillMeta("demo", {
    displayNameZh: "测试技能",
    examplePromptsZh: ["案例一", "案例二", "案例三"],
  });
  assert.equal(result.name, "demo");
  assert.equal(result.displayNameZh, "测试技能");
  assert.match(written, /custom_key: preserve/);
  assert.match(written, /description: Agent trigger/);
  assert.match(written, /# Body/);
});
