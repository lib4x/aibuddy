"use client";

/**
 * Team Component Demo — demonstrates the live card pattern.
 *
 * The spawn_team card reads from teamStateStore and auto-updates.
 * Buttons simulate store mutations (as if backend events arrived).
 *
 * Access: /admin/team-demo
 */
import { useCallback, useRef } from "react";

import type { ToolComponentProps, ToolInlineComponentProps, ZapvolToolPart } from "@zapvol/common";

import { ToolViewProvider } from "@/components/ai-elements/tool-view";
import { useTeamActions, useTeamState } from "@/stores/team-store";
import { TeamDissolveInline, TeamTaskInline } from "@/tools/components/team-inline";
import { TeamCreateComponent, TeamCreateInline } from "@/tools/components/team-spawn";
import { TeamStatusInline } from "@/tools/components/team-status";

// ── Mock part factory ──

function mockPart<T = unknown>(
  toolName: string,
  state: ZapvolToolPart["state"],
  input: unknown,
  output?: T,
): ToolComponentProps<T>["part"] {
  return {
    type: `tool-invocation-${toolName}`,
    toolInvocationId: `mock-${toolName}`,
    toolCallId: `mock-${toolName}`,
    toolName,
    state,
    input,
    output,
  } as unknown as ToolComponentProps<T>["part"];
}

const TEAM_ID = "demo-team-001";

const SPAWN_INPUT = {
  name: "Code Review Team",
  members: [
    { name: "SecurityReviewer", agentType: "research", initialPrompt: "..." },
    { name: "PerfAnalyzer", agentType: "coding", initialPrompt: "..." },
    { name: "TestReviewer", agentType: "general", initialPrompt: "..." },
  ],
};

const SPAWN_OUTPUT = {
  teamId: TEAM_ID,
  name: "Code Review Team",
  members: [
    {
      id: "m-001",
      name: "SecurityReviewer",
      agentType: "research",
      status: "idle",
      taskId: "t-001",
      taskTitle: "Audit authentication flow for vulnerabilities",
    },
    {
      id: "m-002",
      name: "PerfAnalyzer",
      agentType: "coding",
      status: "idle",
      taskId: "t-002",
      taskTitle: "Profile request handlers for latency regressions",
    },
    {
      id: "m-003",
      name: "TestReviewer",
      agentType: "general",
      status: "spawning",
      taskId: "t-003",
      taskTitle: "Inspect new test coverage for missing edge cases",
    },
  ],
};

// ── Simulation controls ──

function SimControls() {
  const { initTeam, addTask, updateTask, updateMember, dissolveTeam, updateTeam } = useTeamActions();
  const team = useTeamState(TEAM_ID);
  const stepRef = useRef(0);

  const nextStep = useCallback(() => {
    const step = stepRef.current++;
    switch (step) {
      case 0:
        // Init team
        initTeam({
          teamId: TEAM_ID,
          name: "Code Review Team",
          status: "active",
          members: [
            { id: "m-001", name: "SecurityReviewer", agentType: "research", status: "idle" },
            { id: "m-002", name: "PerfAnalyzer", agentType: "coding", status: "idle" },
            { id: "m-003", name: "TestReviewer", agentType: "general", status: "spawning" },
          ],
          tasks: [],
          pendingMessages: 0,
        });
        break;
      case 1:
        // Add tasks
        addTask(TEAM_ID, { id: "t-001", title: "Review auth module", status: "claimable" });
        addTask(TEAM_ID, { id: "t-002", title: "Review payment flow", status: "claimable" });
        addTask(TEAM_ID, { id: "t-003", title: "Review API layer", status: "claimable" });
        addTask(TEAM_ID, { id: "t-004", title: "Integration security check", status: "blocked" });
        addTask(TEAM_ID, { id: "t-005", title: "Final consolidated report", status: "blocked" });
        break;
      case 2:
        // Claim + progress
        updateTask(TEAM_ID, "t-001", { status: "in_progress", assignedTo: "m-001" });
        updateTask(TEAM_ID, "t-002", { status: "in_progress", assignedTo: "m-002" });
        updateMember(TEAM_ID, "m-001", { status: "working", currentTaskId: "t-001" });
        updateMember(TEAM_ID, "m-002", { status: "working", currentTaskId: "t-002" });
        updateMember(TEAM_ID, "m-003", { status: "idle" });
        break;
      case 3:
        // Complete first tasks
        updateTask(TEAM_ID, "t-001", {
          status: "completed",
          resultSummary: "Found 2 SQL injection vulnerabilities in auth.ts",
        });
        updateTask(TEAM_ID, "t-002", { status: "completed", resultSummary: "Payment processing is secure" });
        updateTask(TEAM_ID, "t-003", { status: "in_progress", assignedTo: "m-001" });
        updateTask(TEAM_ID, "t-004", { status: "claimable" });
        updateMember(TEAM_ID, "m-001", { status: "working", currentTaskId: "t-003" });
        updateMember(TEAM_ID, "m-002", { status: "idle", currentTaskId: undefined });
        updateTeam(TEAM_ID, { pendingMessages: 2 });
        break;
      case 4:
        // More progress — m-002 fails its remaining task to demonstrate failed state
        updateTask(TEAM_ID, "t-003", { status: "completed", resultSummary: "API rate limiting needs improvement" });
        updateTask(TEAM_ID, "t-004", {
          status: "failed",
          assignedTo: "m-002",
          failureReason:
            "Member ended its turn without calling complete_team_task. Task left unresolved. Last message: Ran out of ideas for integration test scope.",
        });
        updateTask(TEAM_ID, "t-005", { status: "blocked" });
        updateMember(TEAM_ID, "m-002", { status: "failed" });
        updateMember(TEAM_ID, "m-001", { status: "idle", currentTaskId: undefined });
        break;
      case 5:
        // m-003 picks up the slack
        updateTask(TEAM_ID, "t-005", { status: "claimable" });
        updateTask(TEAM_ID, "t-005", { status: "in_progress", assignedTo: "m-003" });
        updateMember(TEAM_ID, "m-001", { status: "done" });
        updateMember(TEAM_ID, "m-003", { status: "working", currentTaskId: "t-005" });
        updateTask(TEAM_ID, "t-005", {
          status: "completed",
          resultSummary: "Final report delivered (skipped t-004 branch)",
        });
        updateMember(TEAM_ID, "m-003", { status: "done", currentTaskId: undefined });
        updateTeam(TEAM_ID, { pendingMessages: 0 });
        break;
      case 6:
        // Dissolve
        dissolveTeam(TEAM_ID);
        break;
      default:
        // Reset
        stepRef.current = 0;
        initTeam({
          teamId: TEAM_ID,
          name: "Code Review Team",
          status: "active",
          members: [
            { id: "m-001", name: "SecurityReviewer", agentType: "research", status: "idle" },
            { id: "m-002", name: "PerfAnalyzer", agentType: "coding", status: "idle" },
            { id: "m-003", name: "TestReviewer", agentType: "general", status: "spawning" },
          ],
          tasks: [],
          pendingMessages: 0,
        });
    }
  }, [initTeam, addTask, updateTask, updateMember, updateTeam, dissolveTeam]);

  const labels = [
    "1. Init team (3 spawning/idle)",
    "2. Add 5 tasks (with deps)",
    "3. Claim + start work (working)",
    "4. Complete 2 tasks",
    "5. Task fails (member errors out)",
    "6. Lead skips failed branch",
    "7. Dissolve",
    "Reset",
  ];

  return (
    <div className="space-y-2">
      <div className="text-muted-foreground text-xs">
        Step {stepRef.current}/{labels.length - 1}
        {team && ` — ${team.tasks.filter((t) => t.status === "completed").length}/${team.tasks.length} tasks`}
      </div>
      <button
        onClick={nextStep}
        className="bg-primary text-primary-foreground hover:bg-primary/90 rounded-md px-3 py-1.5 text-xs font-medium"
      >
        {labels[stepRef.current] ?? "Reset"}
      </button>
    </div>
  );
}

// ── Page ──

export function TeamDemoPage() {
  const team = useTeamState(TEAM_ID);

  return (
    <div className="flex h-full flex-col overflow-y-auto">
      <div className="mx-auto w-full max-w-6xl space-y-6 p-6">
        {/* ── Header ── */}
        <div>
          <h1 className="text-foreground text-lg font-bold">Agent Team — Live Card Demo</h1>
          <p className="text-muted-foreground mt-1 text-sm">
            Click the button to simulate team lifecycle. Both views below subscribe to the same{" "}
            <code className="bg-muted rounded px-1 py-0.5 text-[11px]">useTeamStore</code> and update in real-time. The
            store is fed in production by tool outputs (
            <code className="bg-muted rounded px-1 py-0.5 text-[11px]">team_create</code>,{" "}
            <code className="bg-muted rounded px-1 py-0.5 text-[11px]">team_status</code>) and by{" "}
            <code className="bg-muted rounded px-1 py-0.5 text-[11px]">TOOL_STREAM</code> pushes — the demo dispatches
            the same store mutations directly.
          </p>
        </div>

        {/* ── Controls (full width) ── */}
        <section className="bg-muted/30 rounded-lg border p-4">
          <SimControls />
        </section>

        {/* ── Two-column: chat stream (left) + panel view (right, sticky) ── */}
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-[1fr_360px]">
          {/* Left: simulated chat stream */}
          <section className="space-y-3">
            <h2 className="text-foreground border-b pb-1 text-sm font-semibold">Simulated Chat Stream</h2>

            {/* team_create inline (the ONE live card) */}
            <div className="bg-card rounded-lg border px-3 py-2">
              <ToolViewProvider displayMode="inline">
                <TeamCreateInline
                  part={
                    mockPart(
                      "team_create",
                      "output-available",
                      SPAWN_INPUT,
                      SPAWN_OUTPUT,
                    ) as unknown as ToolInlineComponentProps["part"]
                  }
                />
              </ToolViewProvider>
            </div>

            {/* team_task action=create inline (dispatched via TeamTaskInline) */}
            {team && team.tasks.length > 0 && (
              <div className="bg-card space-y-0.5 rounded-lg border px-3 py-2">
                <ToolViewProvider displayMode="inline">
                  {team.tasks.slice(0, 3).map((t) => (
                    <TeamTaskInline
                      key={t.id}
                      part={
                        mockPart(
                          "team_task",
                          "output-available",
                          { action: "create", teamId: TEAM_ID, title: t.title, description: "" },
                          { action: "create", taskId: t.id, title: t.title, status: t.status },
                        ) as unknown as ToolInlineComponentProps["part"]
                      }
                    />
                  ))}
                  {team.tasks.length > 3 && (
                    <div className="text-muted-foreground text-[10px]">+{team.tasks.length - 3} more tasks</div>
                  )}
                </ToolViewProvider>
              </div>
            )}

            {/* team_status (pure ack — matches production exactly) */}
            {team && team.tasks.length > 0 && (
              <div className="bg-card rounded-lg border px-3 py-2">
                <ToolViewProvider displayMode="inline">
                  <TeamStatusInline
                    part={
                      mockPart(
                        "team_status",
                        "output-available",
                        { teamId: TEAM_ID },
                        {
                          teamId: TEAM_ID,
                          name: team.name,
                          status: team.status,
                          members: team.members,
                          tasks: team.tasks,
                          pendingMessages: team.pendingMessages,
                        },
                      ) as unknown as ToolInlineComponentProps["part"]
                    }
                  />
                </ToolViewProvider>
              </div>
            )}

            {/* team_dissolve */}
            {team?.status === "completed" && (
              <div className="bg-card rounded-lg border px-3 py-2">
                <ToolViewProvider displayMode="inline">
                  <TeamDissolveInline
                    part={
                      mockPart(
                        "team_dissolve",
                        "output-available",
                        { teamId: TEAM_ID },
                        { teamId: TEAM_ID, status: "completed" },
                      ) as unknown as ToolInlineComponentProps["part"]
                    }
                  />
                </ToolViewProvider>
              </div>
            )}
          </section>

          {/* Right: panel view (sticky so it stays visible while scrolling chat) */}
          <section className="space-y-3">
            <div className="lg:sticky lg:top-6">
              <h2 className="text-foreground mb-3 border-b pb-1 text-sm font-semibold">
                Panel View
                <span className="text-muted-foreground ml-2 text-[11px] font-normal">
                  (what the right sidebar shows when user clicks the live card)
                </span>
              </h2>
              <ToolViewProvider displayMode="panel">
                <TeamCreateComponent part={mockPart("team_create", "output-available", SPAWN_INPUT, SPAWN_OUTPUT)} />
              </ToolViewProvider>
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
