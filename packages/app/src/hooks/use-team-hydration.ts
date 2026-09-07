import { useEffect, useRef } from "react";

import type { TeamSnapshot } from "@aibuddy/common";
import type { TeamCreateOutput } from "@aibuddy/common/tools/team.tool";

import { useTeamClient } from "@/context/service-context";
import { useTeamActions, useTeamStore, type TeamMemberState, type TeamTaskState } from "@/stores/team-store";

/**
 * Idempotent seed of the team store from team_create's `output`. Safe to
 * call multiple times: when the team already exists, just refreshes
 * `spawnToolCallId` if a different mount is now the active routing target.
 *
 * Status is seeded as `"active"` placeholder — the snapshot fetch is the
 * authoritative correction path.
 *
 * Exported separately so the inline's transition effect can call it
 * synchronously inside the loading→loaded boundary, closing the WS race window
 * before the `expanded`-gated hydration effect re-fires.
 */
export function seedTeamFromOutput({
  output,
  toolCallId,
}: {
  output: TeamCreateOutput;
  toolCallId: string | undefined;
}) {
  // Compacted cold-open output ({ name, intent, teamId, memberCount } — roster
  // dropped): there's no member list to seed from here. Skip gracefully so the
  // snapshot fetch (keyed by the preserved teamId) can rehydrate the full roster.
  // Guarding also prevents a throw on `output.members.map` that would otherwise
  // abort the same effect BEFORE the snapshot fetch runs.
  if (!output?.teamId || !Array.isArray(output.members)) return;

  const store = useTeamStore.getState();
  const existing = store.teams[output.teamId];
  if (existing) {
    if (existing.spawnToolCallId !== toolCallId) {
      // Silent — re-pinning the routing target is bookkeeping, not activity.
      store.updateTeam(output.teamId, { spawnToolCallId: toolCallId }, { silent: true });
    }
    return;
  }
  // Seed lastActivityAt from the team_create output's server-side createdAt
  // when present (persisted with the tool call, so cold-open of an old
  // conversation correctly reads the team's real birth time). Falls back to
  // Date.now() for legacy outputs that pre-date the field.
  store.initTeam(
    {
      teamId: output.teamId,
      name: output.name,
      status: "active",
      members: output.members.map((m) => ({
        id: m.id,
        name: m.name,
        agentType: m.agentType,
        status: m.status as TeamMemberState["status"],
        // Carry the initial task title so the roster shows `name · task`
        // immediately, before the snapshot populates the full tasks array.
        taskTitle: m.workTitle,
        // Name-based dependsOn from the team_create declaration — drives the
        // roster's "waits on X" relation without any reverse lookup.
        dependsOn: m.dependsOn,
      })),
      tasks: [],
      pendingMessages: 0,
      spawnToolCallId: toolCallId,
    },
    output.createdAt,
  );
}

type SnapshotStoreActions = Pick<ReturnType<typeof useTeamActions>, "updateTeam" | "addTask" | "replaceMemberParts">;

/**
 * Apply an authoritative snapshot into the team store — the shared "PG → store" write used by
 * both the imperative hydration hook and the React Query snapshot hook. Cold-open write: `silent`
 * so re-opening history doesn't bump lastActivityAt; memberParts only fill members with no live WS
 * data (never clobber an in-flight stream). Idempotent — safe to call repeatedly with the same snap.
 */
export function applyTeamSnapshotToStore(teamId: string, snap: TeamSnapshot, actions: SnapshotStoreActions): void {
  const { updateTeam, addTask, replaceMemberParts } = actions;
  if (!snap?.team) return;

  // Cold-open hydration: write historical state without bumping lastActivityAt — re-opening an old
  // conversation is not "activity". For settled teams advance it once to team.completedAt so
  // "X ago" reads relative to the actual end.
  const settledAt = snap.team.status !== "active" ? snap.team.completedAt : undefined;

  const tokensByMember = new Map<string, number>();
  const stepsByMember = new Map<string, number>();
  for (const u of snap.memberUsage) {
    tokensByMember.set(u.memberId, u.totalTokens);
    stepsByMember.set(u.memberId, u.stepCount);
  }

  const taskTitleByMember = new Map<string, string>();
  for (const tk of snap.tasks) {
    if (!tk.assignedTo) continue;
    if (tk.status === "in_progress" || !taskTitleByMember.has(tk.assignedTo)) {
      taskTitleByMember.set(tk.assignedTo, tk.title);
    }
  }
  const latestRunByMember = new Map<string, (typeof snap.memberMessages)[number]>();
  for (const run of snap.memberMessages) latestRunByMember.set(run.memberId, run);
  const deliveriesByTask = new Map<string, typeof snap.taskDeliveries>();
  for (const delivery of snap.taskDeliveries ?? []) {
    const list = deliveriesByTask.get(delivery.taskId) ?? [];
    list.push(delivery);
    deliveriesByTask.set(delivery.taskId, list);
  }

  // Recompute name-based dependsOn from the task graph (dependency task id → its assignee's name).
  const memberIdToName = new Map(snap.members.map((m) => [m.id, m.name]));
  const taskById = new Map(snap.tasks.map((tk) => [tk.id, tk]));
  const dependsOnByMember = new Map<string, string[]>();
  for (const tk of snap.tasks) {
    if (!tk.assignedTo) continue;
    const names = (tk.dependencies ?? [])
      .map((depId) => taskById.get(depId)?.assignedTo)
      .map((depMemberId) => (depMemberId ? memberIdToName.get(depMemberId) : undefined))
      .filter((n): n is string => Boolean(n));
    if (names.length === 0) continue;
    const merged = new Set([...(dependsOnByMember.get(tk.assignedTo) ?? []), ...names]);
    dependsOnByMember.set(tk.assignedTo, [...merged]);
  }

  // Don't clobber a correct seeded dependsOn with an empty reconstruction (teams whose task rows
  // carry no dependency edges) — that would collapse the DAG into one "parallel" wave.
  const seededDependsOn = new Map(
    (useTeamStore.getState().teams[teamId]?.members ?? []).map((m) => [m.id, m.dependsOn]),
  );

  updateTeam(
    teamId,
    {
      status: snap.team.status as "active" | "completed" | "aborted",
      createdAt: snap.team.createdAt,
      members: snap.members.map((m) => ({
        id: m.id,
        name: m.name,
        agentType: m.agentType,
        status: m.status as TeamMemberState["status"],
        latestRunStatus: latestRunByMember.get(m.id)?.runStatus,
        latestRunId: latestRunByMember.get(m.id)?.runId,
        totalTokens: tokensByMember.get(m.id) ?? 0,
        stepCount: stepsByMember.get(m.id) ?? 0,
        taskTitle: taskTitleByMember.get(m.id),
        dependsOn: dependsOnByMember.get(m.id) ?? seededDependsOn.get(m.id),
      })),
      pendingMessages: snap.pendingMessages,
      ...(settledAt ? { lastActivityAt: settledAt } : {}),
    },
    { silent: true },
  );
  for (const task of snap.tasks) {
    addTask(
      teamId,
      {
        id: task.id,
        title: task.title,
        prompt: task.prompt,
        status: task.status as TeamTaskState["status"],
        revision: task.revision,
        revisionInstruction: task.revisionInstruction,
        dependencyRevisions: task.dependencyRevisions,
        assignedTo: task.assignedTo,
        resultSummary: task.result?.summary,
        failureReason: task.failureReason,
        deliveries: (deliveriesByTask.get(task.id) ?? []).map((delivery) => ({
          revision: delivery.revision,
          instruction: delivery.instruction,
          summary: delivery.result.summary,
          artifactPaths: delivery.result.artifactPaths,
          completedAt: delivery.completedAt,
        })),
      },
      { silent: true },
    );
  }
  const byMember = new Map<string, unknown[]>();
  for (const mm of snap.memberMessages) {
    const acc = byMember.get(mm.memberId) ?? [];
    acc.push(...mm.parts);
    byMember.set(mm.memberId, acc);
  }
  const currentMemberParts = useTeamStore.getState().teams[teamId]?.memberParts ?? {};
  for (const [memberId, parts] of byMember) {
    const liveCount = currentMemberParts[memberId]?.length ?? 0;
    if (liveCount === 0 && parts.length > 0) {
      replaceMemberParts(teamId, memberId, parts);
    }
  }
}

export interface SnapshotMemberContext {
  member: TeamMemberState;
  memberParts: unknown[];
  task: TeamTaskState | undefined;
}

/**
 * Resolve ONE member's identity + execution trace + task from a snapshot — the row-owned resolver.
 * A member message row renders its avatar / handoff / process shortcut directly from this, without
 * waiting on the shared store to be hydrated. Returns null if the member id isn't in this team.
 *
 * Mirrors the per-member derivation in `applyTeamSnapshotToStore` (usage rollup, task title,
 * task-graph dependsOn) but for a single member, so the two never disagree on what a member is.
 */
export function resolveMemberFromSnapshot(snap: TeamSnapshot, memberId: string): SnapshotMemberContext | null {
  const m = snap.members.find((x) => x.id === memberId);
  if (!m) return null;

  const usage = snap.memberUsage.find((u) => u.memberId === memberId);
  const memberTasks = snap.tasks.filter((t) => t.assignedTo === memberId);
  const primaryTask = memberTasks.find((t) => t.status === "in_progress") ?? memberTasks[0];

  const memberIdToName = new Map(snap.members.map((x) => [x.id, x.name]));
  const taskById = new Map(snap.tasks.map((t) => [t.id, t]));
  const depNames = new Set<string>();
  for (const t of memberTasks) {
    for (const depId of t.dependencies ?? []) {
      const depAssignee = taskById.get(depId)?.assignedTo;
      const name = depAssignee ? memberIdToName.get(depAssignee) : undefined;
      if (name) depNames.add(name);
    }
  }

  const memberParts = snap.memberMessages.filter((mm) => mm.memberId === memberId).flatMap((mm) => mm.parts);

  const member: TeamMemberState = {
    id: m.id,
    name: m.name,
    agentType: m.agentType,
    status: m.status as TeamMemberState["status"],
    latestRunStatus: snap.memberMessages.findLast((run) => run.memberId === memberId)?.runStatus,
    latestRunId: snap.memberMessages.findLast((run) => run.memberId === memberId)?.runId,
    totalTokens: usage?.totalTokens,
    stepCount: usage?.stepCount,
    taskTitle: primaryTask?.title,
    dependsOn: depNames.size > 0 ? [...depNames] : undefined,
  };
  const task: TeamTaskState | undefined = primaryTask
    ? {
        id: primaryTask.id,
        title: primaryTask.title,
        prompt: primaryTask.prompt,
        status: primaryTask.status as TeamTaskState["status"],
        revision: primaryTask.revision,
        revisionInstruction: primaryTask.revisionInstruction,
        dependencyRevisions: primaryTask.dependencyRevisions,
        assignedTo: primaryTask.assignedTo,
        resultSummary: primaryTask.result?.summary,
        failureReason: primaryTask.failureReason,
        deliveries: (snap.taskDeliveries ?? [])
          .filter((delivery) => delivery.taskId === primaryTask.id)
          .map((delivery) => ({
            revision: delivery.revision,
            instruction: delivery.instruction,
            summary: delivery.result.summary,
            artifactPaths: delivery.result.artifactPaths,
            completedAt: delivery.completedAt,
          })),
      }
    : undefined;
  return { member, memberParts, task };
}

/**
 * Imperative snapshot hydration, keyed by teamId — fetches once per teamId per mount and applies
 * to the store. Used by the team card (via `useTeamHydration`). Prefer the React Query
 * `useTeamSnapshot` for row-driven cold-open resolution (cache + dedup across rows).
 */
export function useTeamSnapshotHydration(teamId: string | undefined, enabled: boolean) {
  const { updateTeam, addTask, replaceMemberParts } = useTeamActions();
  const teamClient = useTeamClient();
  const hydratedRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    if (!enabled || !teamId) return;
    if (hydratedRef.current.has(teamId)) return;
    hydratedRef.current.add(teamId);

    void teamClient
      .getSnapshot(teamId)
      .then((snap) => applyTeamSnapshotToStore(teamId, snap, { updateTeam, addTask, replaceMemberParts }))
      .catch((err) => {
        // eslint-disable-next-line no-console
        console.warn("team snapshot hydration failed", { teamId, err });
      });
  }, [enabled, teamId, updateTeam, addTask, replaceMemberParts, teamClient]);
}

/**
 * Team card hydration — synchronous roster seed (from the `team_create` output) so the card
 * renders instantly, then the authoritative snapshot fetch via `useTeamSnapshotHydration`.
 *
 * `enabled` decouples WHEN from WHAT:
 *   - **Panel** passes `enabled: !!output` — eager, opening the workspace IS the signal.
 *   - **Inline** passes `enabled: expanded` — lazy, pay HTTP only when the user expands. The inline
 *     also calls `seedTeamFromOutput` directly from its loading→loaded transition effect.
 */
export function useTeamHydration({
  enabled,
  output,
  toolCallId,
}: {
  enabled: boolean;
  output: TeamCreateOutput | undefined;
  toolCallId: string | undefined;
}) {
  const teamId = output?.teamId;

  useEffect(() => {
    if (!enabled || !output || !teamId) return;
    seedTeamFromOutput({ output, toolCallId });
  }, [enabled, output, toolCallId, teamId]);

  useTeamSnapshotHydration(teamId, enabled && Boolean(output));
}
