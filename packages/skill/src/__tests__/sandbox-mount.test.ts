import { beforeEach, describe, expect, it, vi } from "vitest";

import type { SkillTreeNode } from "@aibuddy/common";
import type { ISandbox } from "@aibuddy/sandbox";

import { copySkillIntoSandbox, createSkillCopyTracker, skillMountPath } from "../sandbox-mount";

// Drive the registry singleton the copier reads from. `vi.hoisted` so the
// stubs exist before `vi.mock`'s factory (hoisted above imports) references them.
const { readTree, readRawFile } = vi.hoisted(() => ({
  readTree: vi.fn(),
  readRawFile: vi.fn(),
}));
vi.mock("../skill-registry", () => ({
  skillRegistry: { readTree, readRawFile },
}));

const SCOPE = { kind: "system" as const };

interface CapturedWrite {
  path: string;
  content: string;
  createDirs?: boolean;
}

function makeSandbox() {
  const writes: CapturedWrite[] = [];
  const writeFile = vi.fn(async (opts: { path: string; content: string | Uint8Array; createDirs?: boolean }) => {
    writes.push({ path: opts.path, content: String(opts.content), createDirs: opts.createDirs });
    return { path: opts.path, bytesWritten: String(opts.content).length, created: true };
  });
  return { sandbox: { writeFile } as unknown as ISandbox, writes, writeFile };
}

beforeEach(() => {
  readTree.mockReset();
  readRawFile.mockReset();
});

describe("skillMountPath", () => {
  it("maps to the workspace-relative .skills mount", () => {
    expect(skillMountPath("pdf")).toBe(".skills/pdf");
    expect(skillMountPath("pdf", "SKILL.md")).toBe(".skills/pdf/SKILL.md");
    expect(skillMountPath("pdf", "scripts/extract.py")).toBe(".skills/pdf/scripts/extract.py");
  });
});

describe("copySkillIntoSandbox", () => {
  const tree: SkillTreeNode[] = [
    { name: "SKILL.md", type: "file", path: "SKILL.md" },
    {
      name: "scripts",
      type: "directory",
      path: "scripts",
      children: [{ name: "extract.py", type: "file", path: "scripts/extract.py" }],
    },
  ];

  it("copies every file raw into the skill mount, creating dirs", async () => {
    readTree.mockResolvedValue(tree);
    readRawFile.mockImplementation(async (_s: unknown, _n: unknown, rel: string) =>
      rel === "SKILL.md" ? "---\nname: pdf\n---\nbody" : "print(1)",
    );
    const { sandbox, writes } = makeSandbox();

    await copySkillIntoSandbox({ sandbox, scope: SCOPE, name: "pdf" });

    expect(writes).toEqual([
      { path: ".skills/pdf/SKILL.md", content: "---\nname: pdf\n---\nbody", createDirs: true },
      { path: ".skills/pdf/scripts/extract.py", content: "print(1)", createDirs: true },
    ]);
  });

  it("skips a file the tree listed but the raw read misses (race)", async () => {
    readTree.mockResolvedValue(tree);
    readRawFile.mockImplementation(async (_s: unknown, _n: unknown, rel: string) =>
      rel === "SKILL.md" ? "body" : null,
    );
    const { sandbox, writes } = makeSandbox();

    await copySkillIntoSandbox({ sandbox, scope: SCOPE, name: "pdf" });

    expect(writes.map((w) => w.path)).toEqual([".skills/pdf/SKILL.md"]);
  });

  it("no-ops on an empty skill (no writes, no throw)", async () => {
    readTree.mockResolvedValue([]);
    const { sandbox, writeFile } = makeSandbox();

    await expect(copySkillIntoSandbox({ sandbox, scope: SCOPE, name: "empty" })).resolves.toBeUndefined();
    expect(writeFile).not.toHaveBeenCalled();
  });
});

describe("createSkillCopyTracker", () => {
  it("copies a skill once per turn, even under concurrent + repeat calls", async () => {
    const tracker = createSkillCopyTracker();
    const run = vi.fn(async () => {});

    await Promise.all([tracker.copyOnce("a", run), tracker.copyOnce("a", run)]);
    await tracker.copyOnce("a", run);

    expect(run).toHaveBeenCalledTimes(1);
  });

  it("evicts the memo on failure so a later call retries", async () => {
    const tracker = createSkillCopyTracker();
    const fail = vi.fn(async () => {
      throw new Error("boom");
    });

    await expect(tracker.copyOnce("a", fail)).rejects.toThrow("boom");
    await expect(tracker.copyOnce("a", fail)).rejects.toThrow("boom");

    expect(fail).toHaveBeenCalledTimes(2);
  });
});
