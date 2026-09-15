import { simulateReadableStream, ToolLoopAgent } from "ai";
import { MockLanguageModelV3 } from "ai/test";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { SYSTEM_LEAD_AGENT } from "@aibuddy/common";
import type { ISandbox } from "@aibuddy/sandbox";

import { runtimeContextSchema } from "../../../agent/context";
import { buildDelegatedAgentSetup } from "../../../agent/delegated-agent-setup";
import { completeServerConfig } from "../../../agent/tools/complete.tool";
import { teamServerConfig } from "../../../agent/tools/team.tool";
import { createToolRegistry } from "../../../agent/tools/tool-registry";
import { createInMemoryTeamRepository } from "../../../infra/in-memory-team-repository";
import { buildChatToolKeys } from "../../agent/chat-turn-helpers";
import { createTeamCoordinator } from "../team-coordinator";
import { createInMemoryTeamEventBus } from "../team-event-bus";
import { createTeamExecutionService } from "../team-execution";
import { injectCoordinatorMessages } from "../team-mailbox";
import { teamServicesRegistry } from "../team-registry";

const unusedCreditCall = async (): Promise<never> => {
  throw new Error("Recovery must not bill without a run");
};
const creditService = {
  getBalance: unusedCreditCall,
  getHistory: unusedCreditCall,
  getSubscription: unusedCreditCall,
  getUserTier: unusedCreditCall,
  checkQuota: unusedCreditCall,
  assertQuota: unusedCreditCall,
  getSummary: unusedCreditCall,
  consume: unusedCreditCall,
  consumeCredits: unusedCreditCall,
};

async function setup() {
  const repo = createInMemoryTeamRepository();
  const bus = createInMemoryTeamEventBus();
  const coordinator = createTeamCoordinator(repo, bus);
  const execution = {
    launchMember: vi.fn(),
    wakeMember: vi.fn(),
    stopMember: vi.fn(),
    stopAllMembers: vi.fn(),
    teardownTeam: vi.fn(),
  };
  teamServicesRegistry.register({ coordinator, bus, execution });
  const team = await coordinator.createTeam("chat", "Research");
  const lead = await coordinator.spawnMember(
    team.id,
    { name: "Coordinator", agentType: "lead", initialPrompt: "Coordinate" },
    "model",
    "coordinator",
  );
  const member = await coordinator.spawnMember(
    team.id,
    { name: "Researcher", agentType: "research", initialPrompt: "Research" },
    "model",
  );
  const task = await coordinator.createTask(team.id, { title: "Research", prompt: "Research", assignedTo: member.id });
  const sandbox = { workspace: "/workspace", getFileInfo: vi.fn(async () => null) } as unknown as ISandbox;
  const context = runtimeContextSchema.parse({
    taskId: "chat",
    userId: "user",
    sandbox,
    team: { teamId: team.id, memberId: member.id, memberName: member.name },
  });
  const leadContext = runtimeContextSchema.parse({ taskId: "chat", userId: "user", sandbox, team: {} });
  const tools = await teamServerConfig.createTools({
    teamRole: "lead",
    subagentDefs: [
      {
        type: "research",
        description: "Research",
        model: { id: "model", contextWindow: 100000 },
        compactionModel: { id: "model", contextWindow: 100000 },
        maxSteps: 10,
        toolKeys: ["complete"],
        stopConditions: [],
      },
    ],
  });
  const completeTools = await completeServerConfig.createTools({});
  async function call(name: string, input: unknown, memberRun = true) {
    const tool = tools[name] ?? completeTools[name];
    if (!tool?.execute) throw new Error(`Missing tool ${name}`);
    return tool.execute(input, {
      toolCallId: "test",
      messages: [],
      context: memberRun ? context : leadContext,
    } as never);
  }
  return { repo, coordinator, team, lead, member, task, context, leadContext, call, execution, tools };
}

describe("team collaboration contracts", () => {
  beforeEach(() => vi.clearAllMocks());

  it("only exposes communication tools to members", async () => {
    await setup();
    const tools = await teamServerConfig.createTools({ teamRole: "member" });
    expect(Object.keys(tools).sort()).toEqual(["team_send_message", "team_status"]);
    expect(await teamServerConfig.createTools({})).toEqual({});
  });

  it("shares expert identity and budget while preserving member wait semantics", async () => {
    const { context } = await setup();
    const definition = {
      type: "research",
      description: "Research",
      instructions: "Expert identity sentinel",
      model: { id: "model", contextWindow: 100000 },
      compactionModel: { id: "model", contextWindow: 100000 },
      maxSteps: 7,
      toolKeys: ["complete"],
      stopConditions: [],
    };
    const standalone = buildDelegatedAgentSetup({ definition, mode: "subagent", context });
    const member = buildDelegatedAgentSetup({ definition, mode: "member", context });
    for (const setup of [standalone, member]) {
      expect(setup.config.model).toBe(definition.model);
      expect(setup.config.maxSteps).toBe(7);
      expect(setup.instructions).toContain(definition.instructions);
    }
    expect(standalone.config.toolKeys).not.toContain("team");
    expect(member.config.toolKeys).toContain("team");
    expect(standalone.config.stopConditions).toBe(definition.stopConditions);
    context.team!.waitingForReply = true;
    const results = await Promise.all(member.config.stopConditions.map((stop) => stop({ steps: [] })));
    expect(results).toContain(true);
    expect(definition.toolKeys).toEqual(["complete"]);
  });

  it("exposes team_create to the channel Lead even when the base loadout excludes team", async () => {
    await setup();
    const keys = buildChatToolKeys({
      baseToolKeys: ["task", "complete"],
      agentTools: null,
      agentId: SYSTEM_LEAD_AGENT.id,
      conversationType: "channel",
      hasTeamRuntime: true,
    });
    const registry = createToolRegistry();
    registry.register(teamServerConfig);
    const tools = await registry.buildToolSet(keys, { teamRole: keys.includes("team") ? "lead" : undefined });
    expect(tools.team_create).toBeDefined();
    expect(tools.team_replan).toBeDefined();
    expect(tools.team_send_message).toBeDefined();
  });

  it.each([
    { conversationType: "direct", agentId: SYSTEM_LEAD_AGENT.id, hasTeamRuntime: true },
    { conversationType: "channel", agentId: "mentioned-expert", hasTeamRuntime: true },
    { conversationType: "channel", agentId: SYSTEM_LEAD_AGENT.id, hasTeamRuntime: false },
  ])("keeps orchestration out of unsupported chat roles: %j", (role) => {
    const keys = buildChatToolKeys({
      baseToolKeys: ["task", "complete", "team"],
      agentTools: ["complete", "team"],
      ...role,
    });
    expect(keys).toEqual(["complete"]);
  });

  it("queues a question, yields without delivering, and injects its body into the Lead's next steps", async () => {
    const { call, context, leadContext, coordinator, team, task } = await setup();
    await call("team_send_message", {
      to: "Coordinator",
      content: "Which region? Progress: /workspace/notes.md",
      wait_for_reply: true,
    });
    expect(context.team?.waitingForReply).toBe(true);
    expect(await coordinator.getTask(task.id)).toMatchObject({ status: "in_progress" });
    expect(context.team?.deferredActions).toHaveLength(1);
    await injectCoordinatorMessages(leadContext, coordinator);
    expect(leadContext.getRemindersText()).toContain("Which region?");
    expect(leadContext.getRemindersText()).toContain("Researcher");
    await injectCoordinatorMessages(leadContext, coordinator);
    expect(leadContext.getRemindersText().match(/Which region/g)).toHaveLength(1);
    const status = await coordinator.getTeamStatus(team.id);
    expect(status.pendingMessages).toBe(0);
    expect(await call("complete", { summary: "Waiting", paths: [] })).toHaveProperty("blocked");
    expect(await coordinator.getTask(task.id)).toMatchObject({ status: "in_progress" });
  });

  it("keeps ordinary messages nonterminal and rejects Lead/self waits", async () => {
    const { call, context } = await setup();
    await call("team_send_message", { to: "Coordinator", content: "Continuing research" });
    expect(context.team?.waitingForReply).not.toBe(true);
    await expect(
      call("team_send_message", { to: "Researcher", content: "Question", wait_for_reply: true }),
    ).rejects.toThrow("yourself");
    await expect(
      call("team_send_message", { to: "Researcher", content: "Question", wait_for_reply: true }, false),
    ).rejects.toThrow("Member-only");
  });

  it("does not release downstream work when a claimed artifact is missing", async () => {
    const { call, coordinator, team, task } = await setup();
    const downstream = await coordinator.createTask(team.id, {
      title: "Synthesize",
      prompt: "Synthesize",
      dependencies: [task.id],
    });
    expect(await call("complete", { summary: "Report", paths: ["/missing.md"] })).toHaveProperty("blocked");
    expect(await coordinator.getTask(task.id)).toMatchObject({ status: "in_progress" });
    expect(await coordinator.getTask(downstream.id)).toMatchObject({ status: "blocked" });
  });

  it("accepts a summary-only delivery", async () => {
    const { call, coordinator, task } = await setup();
    await call("complete", { summary: "No issues found", paths: [] });
    expect(await coordinator.getTask(task.id)).toMatchObject({
      status: "completed",
      result: { summary: "No issues found" },
    });
  });

  it("clears a failed branch through the public replan tool, preserving its failure evidence", async () => {
    const { call, coordinator, team, member, task, execution } = await setup();
    const downstream = await coordinator.createTask(team.id, {
      title: "Synthesize",
      prompt: "Synthesize",
      dependencies: [task.id],
    });
    await coordinator.reconcileMemberExit(team.id, member.id, "errored");
    await call("team_replan", { cancel: ["Researcher"] }, false);
    expect(await coordinator.getTask(task.id)).toMatchObject({ status: "failed" });
    expect(await coordinator.getTask(downstream.id)).toMatchObject({ status: "cancelled" });
    expect(execution.stopMember).toHaveBeenCalledWith(team.id, member.id);
  });
  it("adds work depending on an already delivered member", async () => {
    const { call, coordinator, team, task, leadContext } = await setup();
    await call("complete", { summary: "Evidence", paths: [] });
    await call(
      "team_replan",
      {
        add: [
          {
            name: "Writer",
            agentType: "research",
            title: "Write",
            prompt: "Use the evidence",
            dependsOn: ["Researcher"],
          },
        ],
      },
      false,
    );
    expect((await coordinator.listTasks(team.id)).find((t) => t.title === "Write")).toMatchObject({
      status: "in_progress",
      dependencies: [task.id],
      dependencyRevisions: { [task.id]: 1 },
    });
    expect(leadContext.team?.deferredActions).toHaveLength(1);
  });

  it("rejects a reference to a branch being cancelled before mutating the graph", async () => {
    const { call, coordinator, team, member, task } = await setup();
    const writer = await coordinator.spawnMember(
      team.id,
      { name: "Writer", agentType: "research", initialPrompt: "Write" },
      "model",
    );
    await coordinator.createTask(team.id, {
      title: "Write",
      prompt: "Write",
      assignedTo: writer.id,
      dependencies: [task.id],
    });
    await expect(
      call(
        "team_replan",
        {
          cancel: ["Researcher"],
          add: [{ name: "Reviewer", agentType: "research", title: "Review", prompt: "Review", dependsOn: ["Writer"] }],
        },
        false,
      ),
    ).rejects.toThrow("after cancellation");
    expect(await coordinator.getTask(task.id)).toMatchObject({ status: "in_progress" });
    expect(await coordinator.getMember(member.id)).not.toMatchObject({ status: "cancelled" });
    expect(await coordinator.getMemberByName(team.id, "Reviewer")).toBeNull();
  });
  it("stops the SDK loop immediately after the wait message instead of asking the model to complete", async () => {
    const { context, tools, coordinator, task } = await setup();
    type StreamPart =
      Awaited<ReturnType<MockLanguageModelV3["doStream"]>> extends { stream: ReadableStream<infer P> } ? P : never;
    const model = new MockLanguageModelV3({
      doStream: async () => ({
        stream: simulateReadableStream<StreamPart>({
          chunks: [
            { type: "stream-start", warnings: [] },
            {
              type: "tool-call",
              toolCallId: "question",
              toolName: "team_send_message",
              input: JSON.stringify({ to: "Coordinator", content: "Which region?", wait_for_reply: true }),
            },
            {
              type: "finish",
              finishReason: { unified: "tool-calls", raw: undefined },
              usage: {
                inputTokens: { total: 1, noCache: 1, cacheRead: undefined, cacheWrite: undefined },
                outputTokens: { total: 1, text: 1, reasoning: undefined },
              },
            },
          ],
        }),
      }),
    });
    const agent = new ToolLoopAgent({
      model,
      tools,
      runtimeContext: context,
      toolsContext: Object.fromEntries(Object.keys(tools).map((name) => [name, context])) as never,
      stopWhen: [() => context.team?.waitingForReply === true],
    });
    const result = await agent.stream({ messages: [{ role: "user", content: "Ask the lead" }] });
    const errors: unknown[] = [];
    for await (const part of result.fullStream) if (part.type === "error") errors.push(part.error);
    expect(errors).toEqual([]);
    expect(model.doStreamCalls).toHaveLength(1);
    expect(await coordinator.getTask(task.id)).toMatchObject({ status: "in_progress" });
  });
  it("keeps a committed wait asleep after rebuilding execution services, then accepts new mail", async () => {
    const { repo, coordinator, team, member, task, lead } = await setup();
    const run = await coordinator.startMemberMessage({
      teamId: team.id,
      memberId: member.id,
      trigger: "spawn",
      taskId: task.id,
      activationMode: "start",
      runId: "waiting-run",
    });
    await coordinator.finalizeMemberMessage({
      messageId: run.id,
      finishReason: "waiting",
      parts: [],
      stepCount: 1,
      inputTokens: 1,
      outputTokens: 1,
      totalTokens: 2,
    });
    // Fresh coordinator/execution instances share only persisted repository state.
    const restartedCoordinator = createTeamCoordinator(repo, createInMemoryTeamEventBus());
    const buildWakeRuntime = vi.fn(async () => null);
    const execution = createTeamExecutionService({
      coordinator: restartedCoordinator,
      buildWakeRuntime,
      creditService,
    });
    await execution.wakeMember(team.id, member.id, "Server restarted", { mode: "resume" });
    expect(buildWakeRuntime).not.toHaveBeenCalled();
    expect(await coordinator.getTask(task.id)).toMatchObject({ status: "in_progress" });
    await coordinator.sendMessage(team.id, lead.id, { to: member.name, content: "Use Europe" });
    await execution.wakeMember(team.id, member.id, "Reply arrived");
    expect(buildWakeRuntime).toHaveBeenCalledTimes(1);
  });

  it("does not lose mail that arrives while a recovery wake holds the lock", async () => {
    const { coordinator, team, member, task, lead } = await setup();
    const run = await coordinator.startMemberMessage({
      teamId: team.id,
      memberId: member.id,
      trigger: "spawn",
      taskId: task.id,
      activationMode: "start",
      runId: "waiting-run",
    });
    await coordinator.finalizeMemberMessage({
      messageId: run.id,
      finishReason: "waiting",
      parts: [],
      stepCount: 1,
      inputTokens: 1,
      outputTokens: 1,
      totalTokens: 2,
    });
    const originalCount = coordinator.countPendingMessages.bind(coordinator);
    vi.spyOn(coordinator, "countPendingMessages")
      .mockImplementationOnce(async () => {
        await coordinator.sendMessage(team.id, lead.id, { to: member.name, content: "Reply during recovery" });
        return 0; // The first read raced the arrival.
      })
      .mockImplementation(originalCount);
    const buildWakeRuntime = vi.fn(async () => null);
    const execution = createTeamExecutionService({ coordinator, buildWakeRuntime, creditService });
    await execution.wakeMember(team.id, member.id, "Restart", { mode: "resume" });
    expect(buildWakeRuntime).toHaveBeenCalledTimes(1);
  });

  it("preflights invalid revisions before cancelling unrelated work", async () => {
    const { call, coordinator, team, task, member } = await setup();
    const other = await coordinator.spawnMember(
      team.id,
      { name: "Other", agentType: "research", initialPrompt: "Other" },
      "model",
    );
    const otherTask = await coordinator.createTask(team.id, { title: "Other", prompt: "Other", assignedTo: other.id });
    await expect(
      call("team_replan", { cancel: [other.name], revise: [{ name: member.name, instruction: "Update" }] }, false),
    ).rejects.toThrow("not completed");
    expect(await coordinator.getTask(otherTask.id)).toMatchObject({ status: "in_progress" });
    expect(await coordinator.getTask(task.id)).toMatchObject({ status: "in_progress" });
  });

  it("rejects duplicate revisions before reopening the delivered task", async () => {
    const { call, coordinator, task } = await setup();
    await call("complete", { summary: "Evidence", paths: [] });
    await expect(
      call(
        "team_replan",
        {
          revise: [
            { name: "Researcher", instruction: "Update one" },
            { name: "Researcher", instruction: "Update two" },
          ],
        },
        false,
      ),
    ).rejects.toThrow("not completed");
    expect(await coordinator.getTask(task.id)).toMatchObject({ status: "completed", revision: 1 });
  });
});
