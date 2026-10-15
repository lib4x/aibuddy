import { describe, expect, it, vi } from "vitest";

import { skillRegistry } from "@aibuddy/skill";

import type { SkillRepository } from "../../repositories/skill-repository";
import { createSkillService } from "../skill-service";

vi.mock("@aibuddy/skill", () => ({ skillRegistry: { listMetas: vi.fn(), readFile: vi.fn(), readTree: vi.fn() } }));

function setup() {
  vi.mocked(skillRegistry.listMetas).mockImplementation(async (scope) =>
    scope.kind === "system"
      ? [
          {
            name: "demo",
            description: "Agent trigger",
            summaryZh: "用户简介",
            displayNameZh: "演示",
            publisher: "Aibuddy",
            updatedAt: "2026-10-13T10:00:00.000Z",
            source: "system",
            cover: "original.png",
            examplePromptsZh: ["测试任务"],
            version: "2",
          },
        ]
      : [],
  );
  vi.mocked(skillRegistry.readFile).mockResolvedValue({ content: "body", path: "SKILL.md" });
  vi.mocked(skillRegistry.readTree).mockResolvedValue([]);
  const toggle = vi.fn();
  const repo: Partial<SkillRepository> = {
    listEnabled: async () => [],
    listSystemSkillCovers: async () => [{ name: "demo", coverImageUrl: "admin.png" }],
    toggleEnabled: toggle,
  };
  return { service: createSkillService(repo as SkillRepository), toggle };
}

describe("skill presentation and membership", () => {
  it("uses the same presentation and cover in list and detail, preserving legacy enablement", async () => {
    const { service } = setup();
    const list = await service.list("user");
    const detail = await service.getDetail("user", "demo", "system");
    const expected = {
      enabled: true,
      displayNameZh: "演示",
      summaryZh: "用户简介",
      coverImage: "admin.png",
      updatedAt: "2026-10-13T10:00:00.000Z",
    };
    expect(list.system[0]).toMatchObject(expected);
    expect(detail).toMatchObject({ ...expected, examplePromptsZh: ["测试任务"], version: "2" });
  });

  it("persists removal and refuses nonexistent or unpublished skills", async () => {
    const { service, toggle } = setup();
    await service.toggleEnabled("user", "demo", "system", false);
    expect(toggle).toHaveBeenCalledWith("user", "demo", "system", false);
    await expect(service.toggleEnabled("user", "missing", "system", true)).rejects.toThrow("Skill not found");
    expect(toggle).toHaveBeenCalledTimes(1);
  });
});
