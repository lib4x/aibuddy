import { beforeEach, describe, expect, it, vi } from "vitest";

import type { ISandbox } from "../../../infra/sandbox";
import type { Logger } from "../../../logger";
import type { RuntimeContext } from "../../context";
import { skillRegistry } from "../index";
import { validateUserSkills } from "../user-activation";

// Replace the whole `./index` re-export — `skillRegistry` becomes a stub we
// drive per test, while pure helpers are reproduced inline (they're trivial
// and copying the logic is more reliable than `importOriginal` here).
//
// Note: `readFile` / `wrapWithTrustBoundary` are NOT mocked because the
// validate-only resolver does not call them — SKILL.md content load and trust
// wrapping now live exclusively in view-skill.tool.ts.
vi.mock("../index", () => ({
  skillRegistry: {
    findInScopes: vi.fn(),
  },
  defaultSkillScopes: (userId: string) => [{ kind: "system" as const }, { kind: "user" as const, userId }],
  buildSkillAuditEvent: (event: Record<string, unknown>) => ({ ...event, timestamp: Date.now() }),
  emitSkillAuditEvent: (log: Logger, event: Record<string, unknown>) => {
    const { type, ...rest } = event as { type: string };
    (log.info as (e: string, c: Record<string, unknown>) => void)(`audit.${type}`, rest);
  },
  filterByAllowedTools: <T extends { allowedTools?: string[] }>(skills: readonly T[], keys: ReadonlySet<string>) =>
    skills.filter((s) => !s.allowedTools || s.allowedTools.length === 0 || s.allowedTools.every((t) => keys.has(t))),
  findUnmetTools: (skill: { allowedTools?: string[] }, keys: ReadonlySet<string>) =>
    skill.allowedTools?.filter((t) => !keys.has(t)) ?? [],
  areSkillsDisabled: (context: { skillsDisabled?: boolean }) => context.skillsDisabled === true,
}));

// ─────────────────────────────────────────────
// Test doubles
// ─────────────────────────────────────────────

interface CapturedLog {
  log: Logger;
  events: Array<{ event: string; ctx: Record<string, unknown> }>;
}

function makeLog(): CapturedLog {
  const events: CapturedLog["events"] = [];
  const log = {
    info: (event: string, ctx: Record<string, unknown> = {}) => {
      events.push({ event, ctx });
    },
    error: vi.fn(),
    warn: vi.fn(),
    debug: vi.fn(),
    child: () => log,
  } as unknown as Logger;
  return { log, events };
}

function makeContext(opts: Partial<{ disabled: boolean }> = {}): RuntimeContext {
  const sandbox = {
    type: "node" as const,
    capabilities: { shell: true },
  } as unknown as ISandbox;
  return {
    taskId: "T1",
    userId: "U1",
    skillsDisabled: opts.disabled ?? false,
    sandbox,
    reminders: [],
  } as unknown as RuntimeContext;
}

const makeMeta = (overrides: Record<string, unknown> = {}) => ({
  name: "x",
  description: "test skill",
  source: "system" as const,
  ...overrides,
});

const SYSTEM_SCOPE = { kind: "system" as const };

const makeLocated = (overrides: Record<string, unknown> = {}) => ({
  meta: makeMeta(overrides),
  scope: SYSTEM_SCOPE,
});

beforeEach(() => {
  vi.clearAllMocks();
});

// ─────────────────────────────────────────────
// Tests — validate-only behavior:
//   * does NOT call readFile (content loads via view_skill on demand)
//   * does NOT wrap with trust boundary (view_skill does that at load time)
//   * emits `skill_activation_requested` on success (not `skill_loaded`)
//   * returns { activated: string[], failures: ... } — no `reminders` field
// ─────────────────────────────────────────────

describe("validateUserSkills", () => {
  it("empty skills list → empty result, no audit, no IO", async () => {
    const { log, events } = makeLog();
    const r = await validateUserSkills({ skills: [], context: makeContext(), toolKeys: [], log });
    expect(r.activated).toEqual([]);
    expect(r.failures).toEqual([]);
    expect(events).toEqual([]);
    expect(skillRegistry.findInScopes).not.toHaveBeenCalled();
  });

  it("skills disabled → every skill fails with skills_disabled, no registry lookups", async () => {
    const { log, events } = makeLog();
    const r = await validateUserSkills({
      skills: ["a", "b"],
      context: makeContext({ disabled: true }),
      toolKeys: [],
      log,
    });

    expect(r.activated).toEqual([]);
    expect(r.failures).toEqual([
      { skillName: "a", code: "skills_disabled", reason: expect.stringContaining("disabled") },
      { skillName: "b", code: "skills_disabled", reason: expect.stringContaining("disabled") },
    ]);
    expect(events.filter((e) => e.event === "audit.skills_disabled")).toHaveLength(2);
    expect(skillRegistry.findInScopes).not.toHaveBeenCalled();
  });

  it("registry findInScopes returns null → skill_not_found per name", async () => {
    const { log } = makeLog();
    vi.mocked(skillRegistry.findInScopes).mockResolvedValue(null);

    const r = await validateUserSkills({
      skills: ["missing"],
      context: makeContext(),
      toolKeys: [],
      log,
    });
    expect(r.failures).toEqual([
      { skillName: "missing", code: "skill_not_found", reason: expect.stringContaining("not registered") },
    ]);
    expect(r.activated).toEqual([]);
  });

  it("allowedTools not satisfied → skill_gate_filtered with unmet list in reason", async () => {
    const { log, events } = makeLog();
    vi.mocked(skillRegistry.findInScopes).mockResolvedValue(makeLocated({ allowedTools: ["needed_tool"] }));

    const r = await validateUserSkills({
      skills: ["x"],
      context: makeContext(),
      toolKeys: ["other_tool"],
      log,
    });

    expect(r.failures[0]).toMatchObject({ skillName: "x", code: "skill_gate_filtered" });
    expect(r.failures[0].reason).toContain("needed_tool");
    expect(events.some((e) => e.event === "audit.skill_gate_filtered")).toBe(true);
    expect(r.activated).toEqual([]);
  });

  it("happy path → activated list contains the name + skill_activation_requested audit", async () => {
    const { log, events } = makeLog();
    vi.mocked(skillRegistry.findInScopes).mockResolvedValue(makeLocated());

    const r = await validateUserSkills({
      skills: ["x"],
      context: makeContext(),
      toolKeys: [],
      log,
    });

    expect(r.failures).toEqual([]);
    expect(r.activated).toEqual(["x"]);

    const requestEvent = events.find((e) => e.event === "audit.skill_activation_requested");
    expect(requestEvent).toBeDefined();
    expect(requestEvent?.ctx).toMatchObject({
      skillName: "x",
      triggeredBy: "user_explicit",
      source: "system",
    });
    // Crucial: validate-only path must NOT emit skill_loaded — that's reserved
    // for view_skill's load-on-demand path.
    expect(events.some((e) => e.event === "audit.skill_loaded")).toBe(false);
  });

  it("mixed success + failure — both surfaced, processing continues past failures", async () => {
    const { log } = makeLog();
    vi.mocked(skillRegistry.findInScopes)
      .mockResolvedValueOnce(makeLocated({ name: "a" }))
      .mockResolvedValueOnce(null) // b not found
      .mockResolvedValueOnce(makeLocated({ name: "c" }));

    const r = await validateUserSkills({
      skills: ["a", "b", "c"],
      context: makeContext(),
      toolKeys: [],
      log,
    });

    expect(r.activated).toEqual(["a", "c"]);
    expect(r.failures).toEqual([
      { skillName: "b", code: "skill_not_found", reason: expect.stringContaining("not registered") },
    ]);
  });

  it("every audit event carries triggeredBy: 'user_explicit' (distinguishes from model_auto)", async () => {
    const { log, events } = makeLog();
    vi.mocked(skillRegistry.findInScopes).mockResolvedValue(makeLocated());

    await validateUserSkills({
      skills: ["x"],
      context: makeContext(),
      toolKeys: [],
      log,
    });

    const auditEvents = events.filter((e) => e.event.startsWith("audit."));
    expect(auditEvents.length).toBeGreaterThan(0);
    for (const e of auditEvents) {
      expect(e.ctx.triggeredBy).toBe("user_explicit");
    }
  });
});
