import { describe, expect, it } from "vitest";

import type { TeamTask } from "@aibuddy/common";

import { pickMemberActivation, shouldWakeMemberAfterRun } from "../team-execution";

function task(id: string, status: TeamTask["status"]): TeamTask {
  return {
    id,
    teamId: "team-1",
    title: id,
    prompt: `Work on ${id}`,
    revision: 1,
    status,
    assignedTo: "member-1",
    dependencies: [],
    dependencyRevisions: {},
    createdAt: 1,
  };
}

describe("pickMemberActivation", () => {
  it("starts a newly assigned in-progress task", () => {
    expect(pickMemberActivation({ inProgress: task("task-1", "in_progress") })).toMatchObject({
      mode: "start",
      task: { id: "task-1" },
    });
  });

  it("resumes an in-progress task only when recovery requests it", () => {
    expect(pickMemberActivation({ inProgress: task("task-1", "in_progress"), requestedMode: "resume" })).toMatchObject({
      mode: "resume",
      task: { id: "task-1" },
    });
  });

  it("revises an already-delivered logical task with the same member", () => {
    const revisionTask = { ...task("task-1", "in_progress"), revision: 2, revisionInstruction: "Apply new facts" };
    expect(pickMemberActivation({ inProgress: revisionTask })).toMatchObject({
      mode: "revise",
      task: { id: "task-1", revision: 2 },
    });
  });

  it("starts a task that just became claimable", () => {
    expect(pickMemberActivation({ claimable: task("task-2", "claimable") })).toMatchObject({
      mode: "start",
      task: { id: "task-2" },
    });
  });

  it("uses message mode when no executable task exists", () => {
    expect(pickMemberActivation({})).toEqual({ mode: "message" });
  });
});

describe("post-run reply reconciliation", () => {
  it("does not self-wake an unfinished task waiting for an answer", () => {
    expect(
      shouldWakeMemberAfterRun({
        hasInProgressTask: true,
        hasClaimableTask: false,
        pendingMessages: 0,
        waitingForReply: true,
      }),
    ).toBe(false);
  });
  it("preserves replies that arrived before the waiting stream released its lock", () => {
    expect(
      shouldWakeMemberAfterRun({
        hasInProgressTask: true,
        hasClaimableTask: false,
        pendingMessages: 1,
        waitingForReply: true,
      }),
    ).toBe(true);
  });
  it("still wakes a revision reopened during stream cleanup", () => {
    expect(
      shouldWakeMemberAfterRun({
        hasInProgressTask: true,
        hasClaimableTask: false,
        pendingMessages: 0,
        waitingForReply: false,
      }),
    ).toBe(true);
  });
});
