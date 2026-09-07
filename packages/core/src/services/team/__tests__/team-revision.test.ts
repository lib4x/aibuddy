import { describe, expect, it } from "vitest";

import { createInMemoryTeamRepository } from "../../../infra/in-memory-team-repository";
import { createTeamCoordinator } from "../team-coordinator";
import { createInMemoryTeamEventBus } from "../team-event-bus";

describe("team task revision history", () => {
  it("preserves append-only deliveries while advancing the current task projection", async () => {
    const repo = createInMemoryTeamRepository();
    const team = await repo.createTeam("host-1", "Research team");
    const member = await repo.addMember(
      team.id,
      { name: "Researcher", agentType: "researcher", initialPrompt: "Research the market" },
      "model-1",
      "member",
    );
    const task = await repo.createTask(team.id, {
      title: "Market research",
      prompt: "Research the market",
      assignedTo: member.id,
    });

    await repo.transitionTaskStatus(task.id, ["pending"], "claimable");
    await repo.transitionTaskStatus(task.id, ["claimable"], "in_progress", member.id);
    await repo.completeTask(task.id, { summary: "Version one", artifactPaths: ["/report-v1.md"] });
    await repo.completeTask(task.id, { summary: "ignored retry", artifactPaths: [] });
    expect(await repo.listTaskDeliveries(task.id)).toHaveLength(1);
    const revised = await repo.reviseTask(task.id, "Include the newly supplied China data");
    expect(revised).toMatchObject({
      revision: 2,
      status: "in_progress",
      revisionInstruction: "Include the newly supplied China data",
      result: { summary: "Version one" },
    });

    await repo.completeTask(task.id, { summary: "Version two", artifactPaths: ["/report-v2.md"] });
    expect(await repo.listTaskDeliveries(task.id)).toMatchObject([
      { revision: 1, result: { summary: "Version one" } },
      { revision: 2, instruction: "Include the newly supplied China data", result: { summary: "Version two" } },
    ]);
  });

  it("allows only one active run claim per member", async () => {
    const repo = createInMemoryTeamRepository();
    const team = await repo.createTeam("host-1", "Run ownership");
    const member = await repo.addMember(
      team.id,
      { name: "Researcher", agentType: "researcher", initialPrompt: "Research" },
      "model-1",
      "member",
    );

    await expect(repo.claimMemberStream(member.id, "run-1")).resolves.toBe(true);
    await expect(repo.claimMemberStream(member.id, "run-2")).resolves.toBe(false);
    await expect(repo.reapMemberStream(member.id, "run-1", new Date(Date.now() - 1))).resolves.toBe(false);
    await expect(repo.reapMemberStream(member.id, "run-1", new Date(Date.now() + 1))).resolves.toBe(true);
    await expect(repo.claimMemberStream(member.id, "run-2")).resolves.toBe(true);
  });

  it("tracks and finalizes a member run independently and idempotently", async () => {
    const repo = createInMemoryTeamRepository();
    const team = await repo.createTeam("host-1", "Run lifecycle");
    const member = await repo.addMember(
      team.id,
      { name: "Writer", agentType: "writer", initialPrompt: "Write" },
      "model-1",
      "member",
    );
    const run = await repo.startMemberMessage({
      runId: "audit-run-1",
      teamId: team.id,
      memberId: member.id,
      trigger: "spawn",
      activationMode: "start",
    });
    expect(run.runStatus).toBe("running");

    const completed = await repo.finalizeMemberMessage({
      messageId: run.id,
      finishReason: "idle",
      parts: [],
      stepCount: 1,
      inputTokens: 10,
      outputTokens: 5,
      totalTokens: 15,
    });
    expect(completed.runStatus).toBe("completed");

    const retry = await repo.finalizeMemberMessage({
      messageId: run.id,
      finishReason: "error",
      parts: [],
      stepCount: 2,
      inputTokens: 20,
      outputTokens: 10,
      totalTokens: 30,
    });
    expect(retry).toMatchObject({ runStatus: "completed", totalTokens: 15 });

    const orphan = await repo.startMemberMessage({
      runId: "audit-run-2",
      teamId: team.id,
      memberId: member.id,
      trigger: "wake",
      activationMode: "resume",
    });
    await expect(repo.interruptMemberRun(member.id, "audit-run-2", "recovered after crash")).resolves.toBe(true);
    await expect(repo.listMemberMessages(member.id)).resolves.toContainEqual(
      expect.objectContaining({
        id: orphan.id,
        runStatus: "interrupted",
        finishReason: "cancelled",
        errorMessage: "recovered after crash",
      }),
    );
  });

  it("does not let failure or cancellation overwrite a completed delivery", async () => {
    const repo = createInMemoryTeamRepository();
    const team = await repo.createTeam("host-1", "Terminal transition guards");
    const task = await repo.createTask(team.id, { title: "Deliver", prompt: "Deliver" });
    await repo.transitionTaskStatus(task.id, ["pending"], "claimable");
    await repo.transitionTaskStatus(task.id, ["claimable"], "in_progress");
    await repo.completeTask(task.id, { summary: "Delivered", artifactPaths: [] });

    await expect(repo.failTask(task.id, "errored", "late error")).rejects.toThrow(
      "cannot transition to failed",
    );
    await expect(repo.cancelTask(task.id, "late cancellation")).rejects.toThrow(
      "cannot transition to cancelled",
    );
    await expect(repo.getTask(task.id)).resolves.toMatchObject({
      status: "completed",
      result: { summary: "Delivered" },
    });
  });
});

describe("team revision dependency propagation", () => {
  it("marks delivered downstream work stale and records the revised upstream version it consumes", async () => {
    const repo = createInMemoryTeamRepository();
    const coordinator = createTeamCoordinator(repo, createInMemoryTeamEventBus());
    const team = await coordinator.createTeam("host-1", "Revision DAG");
    const upstreamMember = await coordinator.spawnMember(
      team.id,
      { name: "Researcher", agentType: "researcher", initialPrompt: "Research" },
      "model-1",
    );
    const downstreamMember = await coordinator.spawnMember(
      team.id,
      { name: "Writer", agentType: "writer", initialPrompt: "Write" },
      "model-1",
    );
    const upstream = await coordinator.createTask(team.id, {
      title: "Research",
      prompt: "Research",
      assignedTo: upstreamMember.id,
    });
    const downstream = await coordinator.createTask(team.id, {
      title: "Write report",
      prompt: "Write",
      assignedTo: downstreamMember.id,
      dependencies: [upstream.id],
    });

    await coordinator.completeTask(upstream.id, { summary: "Research v1", artifactPaths: [] });
    await coordinator.claimTask(team.id, downstream.id, downstreamMember.id);
    await coordinator.completeTask(downstream.id, { summary: "Report v1", artifactPaths: [] });

    await coordinator.reviseTask(upstream.id, "Apply corrected source data");
    expect(await coordinator.getTask(upstream.id)).toMatchObject({ revision: 2, status: "in_progress" });
    expect(await coordinator.getTask(downstream.id)).toMatchObject({ revision: 2, status: "stale" });

    await coordinator.completeTask(upstream.id, { summary: "Research v2", artifactPaths: [] });
    expect(await coordinator.getTask(downstream.id)).toMatchObject({ status: "claimable" });
    await coordinator.claimTask(team.id, downstream.id, downstreamMember.id);
    expect(await coordinator.getTask(downstream.id)).toMatchObject({
      dependencyRevisions: { [upstream.id]: 2 },
    });
    await coordinator.completeTask(downstream.id, { summary: "Report v2", artifactPaths: [] });

    expect(await coordinator.listTaskDeliveries(downstream.id)).toMatchObject([
      { revision: 1, dependencyRevisions: { [upstream.id]: 1 } },
      { revision: 2, dependencyRevisions: { [upstream.id]: 2 } },
    ]);
  });
});
