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
import {
  ClaimTaskInline,
  CompleteTeamTaskInline,
  CreateTeamTaskInline,
  DissolveTeamInline,
  SendTeamMessageInline,
} from "@/tools/components/team-inline";
import { SpawnTeamComponent, SpawnTeamInline } from "@/tools/components/team-spawn";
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
    { id: "m-001", name: "SecurityReviewer", agentType: "research", status: "running" },
    { id: "m-002", name: "PerfAnalyzer", agentType: "coding", status: "running" },
    { id: "m-003", name: "TestReviewer", agentType: "general", status: "idle" },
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
            { id: "m-001", name: "SecurityReviewer", agentType: "research", status: "running" },
            { id: "m-002", name: "PerfAnalyzer", agentType: "coding", status: "running" },
            { id: "m-003", name: "TestReviewer", agentType: "general", status: "idle" },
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
        updateTask(TEAM_ID, "t-001", { status: "in_progress", assignedTo: "SecurityReviewer" });
        updateTask(TEAM_ID, "t-002", { status: "in_progress", assignedTo: "PerfAnalyzer" });
        updateMember(TEAM_ID, "m-003", { status: "running" });
        break;
      case 3:
        // Complete first tasks
        updateTask(TEAM_ID, "t-001", {
          status: "completed",
          resultSummary: "Found 2 SQL injection vulnerabilities in auth.ts",
        });
        updateTask(TEAM_ID, "t-002", { status: "completed", resultSummary: "Payment processing is secure" });
        updateTask(TEAM_ID, "t-003", { status: "in_progress", assignedTo: "SecurityReviewer" });
        updateTask(TEAM_ID, "t-004", { status: "claimable" });
        updateTeam(TEAM_ID, { pendingMessages: 2 });
        break;
      case 4:
        // More progress
        updateTask(TEAM_ID, "t-003", { status: "completed", resultSummary: "API rate limiting needs improvement" });
        updateTask(TEAM_ID, "t-004", { status: "in_progress", assignedTo: "TestReviewer" });
        updateTask(TEAM_ID, "t-005", { status: "claimable" });
        updateMember(TEAM_ID, "m-002", { status: "completed" });
        break;
      case 5:
        // All done
        updateTask(TEAM_ID, "t-004", { status: "completed", resultSummary: "All integration points verified" });
        updateTask(TEAM_ID, "t-005", { status: "completed", resultSummary: "Comprehensive report delivered" });
        updateMember(TEAM_ID, "m-001", { status: "completed" });
        updateMember(TEAM_ID, "m-003", { status: "completed" });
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
            { id: "m-001", name: "SecurityReviewer", agentType: "research", status: "running" },
            { id: "m-002", name: "PerfAnalyzer", agentType: "coding", status: "running" },
            { id: "m-003", name: "TestReviewer", agentType: "general", status: "idle" },
          ],
          tasks: [],
          pendingMessages: 0,
        });
    }
  }, [initTeam, addTask, updateTask, updateMember, updateTeam, dissolveTeam]);

  const labels = [
    "1. Init team (3 members)",
    "2. Add 5 tasks",
    "3. Claim + start work",
    "4. Complete 2 tasks",
    "5. Complete 3 more",
    "6. All done",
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
      <div className="mx-auto w-full max-w-3xl space-y-8 p-6">
        <div>
          <h1 className="text-foreground text-lg font-bold">Agent Team — Live Card Demo</h1>
          <p className="text-muted-foreground text-sm">
            Click the button to simulate team lifecycle. The live card below updates in real-time.
          </p>
        </div>

        {/* ── Controls ── */}
        <section className="bg-muted/30 rounded-lg border p-4">
          <SimControls />
        </section>

        {/* ── Simulated chat stream ── */}
        <section className="space-y-3">
          <h2 className="text-foreground border-b pb-1 text-sm font-semibold">Simulated Chat Stream</h2>

          {/* spawn_team inline (the ONE live card) */}
          <div className="bg-card rounded-lg border px-3 py-2">
            <ToolViewProvider displayMode="inline">
              <SpawnTeamInline
                part={
                  mockPart(
                    "spawn_team",
                    "output-available",
                    SPAWN_INPUT,
                    SPAWN_OUTPUT,
                  ) as unknown as ToolInlineComponentProps["part"]
                }
              />
            </ToolViewProvider>
          </div>

          {/* Simulated action badges */}
          {team && team.tasks.length > 0 && (
            <div className="bg-card space-y-0.5 rounded-lg border px-3 py-2">
              <ToolViewProvider displayMode="inline">
                {team.tasks.slice(0, 3).map((t) => (
                  <CreateTeamTaskInline
                    key={t.id}
                    part={
                      mockPart(
                        "create_team_task",
                        "output-available",
                        { teamId: TEAM_ID, title: t.title },
                        { taskId: t.id, title: t.title, status: t.status },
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

          {/* team_status inline (minimal) */}
          {team && team.tasks.length > 0 && (
            <div className="bg-card rounded-lg border px-3 py-2">
              <ToolViewProvider displayMode="inline">
                <TeamStatusInline
                  part={
                    mockPart(
                      "team_status",
                      "output-available",
                      {},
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

          {/* dissolve_team */}
          {team?.status === "completed" && (
            <div className="bg-card rounded-lg border px-3 py-2">
              <ToolViewProvider displayMode="inline">
                <DissolveTeamInline
                  part={
                    mockPart(
                      "dissolve_team",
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

        {/* ── Panel view (what you see when clicking the live card) ── */}
        <section className="space-y-3">
          <h2 className="text-foreground border-b pb-1 text-sm font-semibold">Panel View (click live card to open)</h2>
          <ToolViewProvider displayMode="panel">
            <SpawnTeamComponent part={mockPart("spawn_team", "output-available", SPAWN_INPUT, SPAWN_OUTPUT)} />
          </ToolViewProvider>
        </section>
      </div>
    </div>
  );
}
