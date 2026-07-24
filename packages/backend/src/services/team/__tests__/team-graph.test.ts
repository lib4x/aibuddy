import { describe, expect, it } from "vitest";

import { TEAM_MESSAGE_BROADCAST, TEAM_ROLE_COORDINATOR, TEAM_ROLE_WORKER } from "@zapvol/common";
import type { TeamMember, TeamRole, TeamTask } from "@zapvol/common";

import type { TeamChangeEvent } from "../team-event-bus";
import { computeWakePlan, findMemberByName, type TeamGraphSnapshot } from "../team-graph";

// ── Fixtures ───────────────────────────────────────────────────────────────
// A linear-ish team: Coordinator + two upstream researchers feeding a synthesizer.

function member(id: string, name: string, role: TeamRole = TEAM_ROLE_WORKER): TeamMember {
  return { id, teamId: "t", name, agentType: "x", role, status: "idle", modelId: "m", createdAt: 0 };
}
function task(id: string, assignedTo: string, status: TeamTask["status"], dependencies: string[] = []): TeamTask {
  return { id, teamId: "t", title: id, prompt: "", status, assignedTo, dependencies, createdAt: 0 };
}

const CO = member("co", "Coordinator", TEAM_ROLE_COORDINATOR);
const A = member("a", "ResearcherA");
const B = member("b", "ResearcherB");
const S = member("s", "Synthesizer");
const MEMBERS = [CO, A, B, S];

const ev = (e: Partial<TeamChangeEvent> & Pick<TeamChangeEvent, "type">): TeamChangeEvent => ({
  teamId: "t",
  at: 0,
  ...e,
});

describe("computeWakePlan — task_completed", () => {
  it("hands off to a downstream member that just became claimable; Coordinator stays asleep", () => {
    // B completes (last upstream) → Synthesizer's task flips to claimable.
    const snapshot: TeamGraphSnapshot = {
      members: MEMBERS,
      tasks: [
        task("ta", "a", "completed"),
        task("tb", "b", "completed"),
        task("ts", "s", "claimable", ["ta", "tb"]),
      ],
    };
    const plan = computeWakePlan(snapshot, ev({ type: "task_completed", memberId: "b", taskId: "tb" }));
    expect(plan).toEqual({ coordinator: false, members: ["s"] });
  });

  it("does NOT wake the Coordinator while other members are still working", () => {
    // A completes but B is still in_progress and Synthesizer is still blocked.
    const snapshot: TeamGraphSnapshot = {
      members: MEMBERS,
      tasks: [
        task("ta", "a", "completed"),
        task("tb", "b", "in_progress"),
        task("ts", "s", "blocked", ["ta", "tb"]),
      ],
    };
    const plan = computeWakePlan(snapshot, ev({ type: "task_completed", memberId: "a", taskId: "ta" }));
    expect(plan).toEqual({ coordinator: false, members: [] });
  });

  it("does NOT wake a member whose task is claimable but a dependency is not actually completed (drift guard)", () => {
    // Defensive: `claimable` says go, but the dep graph says otherwise. We verify
    // deps from the snapshot and refuse to spawn the member on a stale flag.
    const snapshot: TeamGraphSnapshot = {
      members: MEMBERS,
      tasks: [
        task("ta", "a", "completed"),
        task("tb", "b", "in_progress"),
        task("ts", "s", "claimable", ["ta", "tb"]), // marked claimable, but tb still in_progress
      ],
    };
    const plan = computeWakePlan(snapshot, ev({ type: "task_completed", memberId: "a", taskId: "ta" }));
    // Synthesizer NOT woken (dep tb incomplete); someone still working → Coordinator asleep.
    expect(plan).toEqual({ coordinator: false, members: [] });
  });

  it("wakes the Coordinator only when the team has quiesced (no one unblocked, no one working)", () => {
    // Final task done → nothing claimable, nothing in progress → deliver time.
    const snapshot: TeamGraphSnapshot = {
      members: MEMBERS,
      tasks: [
        task("ta", "a", "completed"),
        task("tb", "b", "completed"),
        task("ts", "s", "completed", ["ta", "tb"]),
      ],
    };
    const plan = computeWakePlan(snapshot, ev({ type: "task_completed", memberId: "s", taskId: "ts" }));
    expect(plan).toEqual({ coordinator: true, members: [] });
  });

  it("wakes the Coordinator on a stall (only blocked tasks remain, no one working)", () => {
    const snapshot: TeamGraphSnapshot = {
      members: MEMBERS,
      tasks: [
        task("ta", "a", "completed"),
        task("tb", "b", "failed"),
        task("ts", "s", "blocked", ["ta", "tb"]),
      ],
    };
    const plan = computeWakePlan(snapshot, ev({ type: "task_completed", memberId: "a", taskId: "ta" }));
    expect(plan).toEqual({ coordinator: true, members: [] });
  });

  it("wakes the closer itself for a self-downstream task its own completion just unblocked", () => {
    // A owns a second task (ta2) that was blocked on ta1; completing ta1 makes ta2
    // ready. The closer must be woken for it — excluding the closer would strand
    // ta2 if A's stream had already idle-exited. B still working → Coordinator asleep.
    const snapshot: TeamGraphSnapshot = {
      members: MEMBERS,
      tasks: [
        task("ta1", "a", "completed"),
        task("ta2", "a", "claimable", ["ta1"]),
        task("tb", "b", "in_progress"),
      ],
    };
    const plan = computeWakePlan(snapshot, ev({ type: "task_completed", memberId: "a", taskId: "ta1" }));
    expect(plan).toEqual({ coordinator: false, members: ["a"] });
  });
});

describe("computeWakePlan — messages & terminal events", () => {
  const snapshot: TeamGraphSnapshot = { members: MEMBERS, tasks: [] };

  it("routes a direct peer message to only that member (no Coordinator)", () => {
    const plan = computeWakePlan(snapshot, ev({ type: "message_sent", messageFrom: "a", messageTo: "b" }));
    expect(plan).toEqual({ coordinator: false, members: ["b"] });
  });

  it("routes a message addressed to the Coordinator to the Coordinator only", () => {
    const plan = computeWakePlan(snapshot, ev({ type: "message_sent", messageFrom: "a", messageTo: "co" }));
    expect(plan).toEqual({ coordinator: true, members: [] });
  });

  it("broadcast wakes every peer except the sender, plus the Coordinator", () => {
    const plan = computeWakePlan(
      snapshot,
      ev({ type: "message_sent", messageFrom: "a", messageTo: TEAM_MESSAGE_BROADCAST }),
    );
    expect(plan.coordinator).toBe(true);
    expect(new Set(plan.members)).toEqual(new Set(["b", "s"]));
  });

  it("task_failed and task_cancelled escalate to the Coordinator", () => {
    for (const type of ["task_failed", "task_cancelled"] as const) {
      expect(computeWakePlan(snapshot, ev({ type, memberId: "a", taskId: "ta" }))).toEqual({
        coordinator: true,
        members: [],
      });
    }
  });

  it("team_dissolved wakes the Coordinator", () => {
    expect(computeWakePlan(snapshot, ev({ type: "team_dissolved" }))).toEqual({ coordinator: true, members: [] });
  });
});

describe("findMemberByName", () => {
  it("resolves by exact name", () => {
    expect(findMemberByName(MEMBERS, "Synthesizer")?.id).toBe("s");
    expect(findMemberByName(MEMBERS, "nope")).toBeUndefined();
  });
});
