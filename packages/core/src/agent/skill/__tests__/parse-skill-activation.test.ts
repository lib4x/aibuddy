import { describe, expect, it } from "vitest";

import { getSkillSlashState, parseSkillActivation, scanSkillSegments } from "@aibuddy/common";

describe("parseSkillActivation", () => {
  it("extracts a single leading skill", () => {
    const r = parseSkillActivation("/code-review please look at this PR");
    expect(r.skills).toEqual(["code-review"]);
    expect(r.cleanText).toBe("please look at this PR");
  });

  it("extracts multiple consecutive leading skills", () => {
    const r = parseSkillActivation("/code-review /security-audit fix this");
    expect(r.skills).toEqual(["code-review", "security-audit"]);
    expect(r.cleanText).toBe("fix this");
  });

  it("stops at first non-slash token — slash mid-text stays in text", () => {
    const r = parseSkillActivation("/code-review look at /etc/passwd");
    expect(r.skills).toEqual(["code-review"]);
    expect(r.cleanText).toBe("look at /etc/passwd");
  });

  it("does not extract path-like /foo/bar (no whitespace after name)", () => {
    const r = parseSkillActivation("/etc/passwd has the answer");
    expect(r.skills).toEqual([]);
    expect(r.cleanText).toBe("/etc/passwd has the answer");
  });

  it("treats /foo:something as not-a-slash-command (no whitespace after)", () => {
    const r = parseSkillActivation("/foo:bar baz");
    expect(r.skills).toEqual([]);
    expect(r.cleanText).toBe("/foo:bar baz");
  });

  it("supports skill-only input (no trailing text)", () => {
    const r = parseSkillActivation("/code-review");
    expect(r.skills).toEqual(["code-review"]);
    expect(r.cleanText).toBe("");
  });

  it("handles leading whitespace before first slash", () => {
    const r = parseSkillActivation("   /security do a check");
    expect(r.skills).toEqual(["security"]);
    expect(r.cleanText).toBe("do a check");
  });

  it("returns empty skills for plain text input", () => {
    const r = parseSkillActivation("hello world");
    expect(r.skills).toEqual([]);
    expect(r.cleanText).toBe("hello world");
  });

  it("returns empty for empty input", () => {
    const r = parseSkillActivation("");
    expect(r.skills).toEqual([]);
    expect(r.cleanText).toBe("");
  });

  it("dedupes consecutive same skill, first occurrence wins", () => {
    const r = parseSkillActivation("/foo /bar /foo go");
    expect(r.skills).toEqual(["foo", "bar"]);
    expect(r.cleanText).toBe("go");
  });

  it("supports newlines between skills and text", () => {
    const r = parseSkillActivation("/code-review\n/security\n\nfix the auth flow");
    expect(r.skills).toEqual(["code-review", "security"]);
    expect(r.cleanText).toBe("fix the auth flow");
  });

  it("does not extract slash commands not at start (after content)", () => {
    const r = parseSkillActivation("hello /code-review world");
    expect(r.skills).toEqual([]);
    expect(r.cleanText).toBe("hello /code-review world");
  });

  it("rejects bare slash, digits-only name, slash-dash (no skill activation)", () => {
    expect(parseSkillActivation("/").skills).toEqual([]);
    expect(parseSkillActivation("/123 go").skills).toEqual([]);
    expect(parseSkillActivation("/-foo go").skills).toEqual([]);
  });

  it("preserves bare trailing slash in cleanText (not silently dropped)", () => {
    expect(parseSkillActivation("/").cleanText).toBe("/");
    expect(parseSkillActivation("/foo /").cleanText).toBe("/");
  });

  it("accepts underscore and digit (after first letter) in skill name", () => {
    const r = parseSkillActivation("/code_review2 hi");
    expect(r.skills).toEqual(["code_review2"]);
  });

  it("preserves internal whitespace and content of cleanText", () => {
    const r = parseSkillActivation("/foo   line one\nline two");
    expect(r.skills).toEqual(["foo"]);
    expect(r.cleanText).toBe("line one\nline two");
  });

  describe("with knownSkills filter (registry-aware)", () => {
    const known = new Set(["code-review", "security"]);

    it("extracts only registered names; unknown slash tokens go to cleanText", () => {
      const r = parseSkillActivation("/code-review /xyz fix the bug", { knownSkills: known });
      expect(r.skills).toEqual(["code-review"]);
      // /xyz survives as plain text because it's not in the known set.
      expect(r.cleanText).toBe("/xyz fix the bug");
    });

    it("typo skill alone → no activation, raw becomes the cleanText", () => {
      const r = parseSkillActivation("/xyz hello", { knownSkills: known });
      expect(r.skills).toEqual([]);
      expect(r.cleanText).toBe("/xyz hello");
    });

    it("EOF-terminated unknown name (still typing) treated as text", () => {
      const r = parseSkillActivation("/co", { knownSkills: known });
      expect(r.skills).toEqual([]);
      expect(r.cleanText).toBe("/co");
    });

    it("default (no opts) keeps pre-existing behavior — all named tokens extract", () => {
      const r = parseSkillActivation("/xyz hello");
      expect(r.skills).toEqual(["xyz"]);
      expect(r.cleanText).toBe("hello");
    });
  });
});

describe("scanSkillSegments — single source of truth", () => {
  it("reconstructs original text by concatenating raws (invariant)", () => {
    const inputs = [
      "/code-review hello world",
      "/foo /bar",
      "  /security    do a check",
      "/etc/passwd has the answer",
      "hello /code-review",
      "",
      "/code-review",
    ];
    for (const t of inputs) {
      const segs = scanSkillSegments(t);
      expect(segs.map((s) => s.raw).join("")).toBe(t);
    }
  });

  it("emits skill segments with trailing whitespace in raw", () => {
    const segs = scanSkillSegments("/foo /bar baz");
    expect(segs).toEqual([
      { type: "skill", name: "foo", raw: "/foo " },
      { type: "skill", name: "bar", raw: "/bar " },
      { type: "text", raw: "baz" },
    ]);
  });

  it("EOF-terminated slash → partial (last)", () => {
    const segs = scanSkillSegments("/code-review /sec");
    expect(segs[segs.length - 1]).toEqual({ type: "partial", name: "sec", raw: "/sec" });
  });

  it("path-like /foo/bar → entire input is text", () => {
    expect(scanSkillSegments("/etc/passwd")).toEqual([{ type: "text", raw: "/etc/passwd" }]);
  });

  it("partial absorbs leading whitespace into raw", () => {
    expect(scanSkillSegments("  /foo")).toEqual([{ type: "partial", name: "foo", raw: "  /foo" }]);
  });

  it("bare trailing slash → empty-name partial (picker should open)", () => {
    expect(scanSkillSegments("/")).toEqual([{ type: "partial", name: "", raw: "/" }]);
    expect(scanSkillSegments("/foo /")).toEqual([
      { type: "skill", name: "foo", raw: "/foo " },
      { type: "partial", name: "", raw: "/" },
    ]);
  });
});

describe("getSkillSlashState — picker activation", () => {
  it("active when only slash tokens + trailing partial", () => {
    expect(getSkillSlashState("/code-review /se")).toEqual({
      active: true,
      prefix: "/code-review ",
      query: "se",
    });
  });

  it("active for a single in-flight slash", () => {
    expect(getSkillSlashState("/sec")).toEqual({ active: true, prefix: "", query: "sec" });
  });

  it("inactive once any text follows a slash", () => {
    expect(getSkillSlashState("/code-review hello")).toEqual({ active: false });
  });

  it("inactive when input has no leading slash", () => {
    expect(getSkillSlashState("hello world")).toEqual({ active: false });
  });

  it("inactive after a completed slash + trailing space (no partial)", () => {
    expect(getSkillSlashState("/code-review ")).toEqual({ active: false });
  });

  it("inactive on path-like input", () => {
    expect(getSkillSlashState("/etc/passwd")).toEqual({ active: false });
  });

  it("prefix preserves whitespace exactly so commit can append cleanly", () => {
    const state = getSkillSlashState("/a /b /c");
    expect(state).toEqual({ active: true, prefix: "/a /b ", query: "c" });
    if (!state.active) throw new Error("unreachable");
    // Selecting "ccc" → commit produces "/a /b /ccc " with proper separators.
    expect(`${state.prefix}/ccc `).toBe("/a /b /ccc ");
  });

  it("bare slash alone opens picker with empty query (show full list)", () => {
    expect(getSkillSlashState("/")).toEqual({ active: true, prefix: "", query: "" });
  });

  it("bare slash after completed skills opens picker keeping prefix", () => {
    expect(getSkillSlashState("/foo /")).toEqual({ active: true, prefix: "/foo ", query: "" });
  });
});
