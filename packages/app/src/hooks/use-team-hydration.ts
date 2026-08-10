import { useEffect, useRef } from "react";

import type { TeamCreateOutput } from "@aibuddy/common/tools/team.tool";

import { useTeamClient } from "@/context/service-context";
import { useTeamActions, useTeamStore, type TeamMemberState, type TeamTaskState } from "@/stores/team-store";

/**
 * Idempotent seed of the team store from team_create's `output`. Safe to
 * call multiple times: when the team already exists, just refreshes
 * `spawnToolCallId` if a different mount is now the active routing target.
 *
 * Status is seeded as `"active"` placeholder — the snapshot fetch in
 * `useTeamHydration` is the authoritative correction path.
 *
 * Exported separately from the hook so the inline's transition effect can
 * call it synchronously inside the loading→loaded boundary, closing the WS
 * race window before the `expanded`-gated hydration effect re-fires.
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

/**
 * Two-step team_create rehydration shared by inline and panel.
 *
 *   1. **Idempotent seed** via `seedTeamFromOutput` — synchronous, makes
 *      `liveState` defined within the same render cycle so renderers that
 *      need `team: TeamState` can mount.
 *   2. **Snapshot fetch** (once per teamId per component instance) — pulls
 *      authoritative status / tasks / memberParts from PG. The memberParts
 *      apply skips members with existing WS data so mid-stream live feeds
 *      aren't clobbered; members[] and tasks[] are replaced wholesale.
 *
 * `enabled` decouples WHEN from WHAT:
 *
 *   - **Panel** passes `enabled: !!output` — eager, opening the workspace
 *     IS the signal that fresh data is wanted.
 *   - **Inline** passes `enabled: expanded` — lazy, pay HTTP only when the
 *     user expands. The inline also calls `seedTeamFromOutput` directly
 *     from its loading→loaded transition effect; without that synchronous
 *     seed, WS events arriving in the gap between tool-completion and
 *     auto-pin propagation would no-op against an unseeded store.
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
  const { updateTeam, addTask, replaceMemberParts } = useTeamActions();
  const teamClient = useTeamClient();
  const hydratedRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    if (!enabled || !output) return;
    const teamId = output.teamId;
    // Pre-fix compacted outputs could lack the join key entirely — without it
    // neither seed nor snapshot can target a team, so there's nothing to do.
    if (!teamId) return;

    seedTeamFromOutput({ output, toolCallId });

    if (hydratedRef.current.has(teamId)) return;
    hydratedRef.current.add(teamId);

    void teamClient
      .getSnapshot(teamId)
      .then((snap) => {
        if (!snap?.team) return;
        // Cold-open hydration: write historical state without bumping
        // lastActivityAt — re-opening an old conversation is not "activity",
        // so "X ago" must keep reflecting the team's real last server-side
        // event (anchored at output.createdAt by seedTeamFromOutput, then
        // advanced by WS events once they start arriving). For completed
        // teams the snapshot can advance it one last time to team.completedAt
        // so "X ago" reads relative to the actual end, not the spawn time.
        const settledAt = snap.team.status !== "active" ? snap.team.completedAt : undefined;

        // Per-member cumulative token total (exact — summed over all runs
        // server-side in `memberUsage`, not the capped parts list).
        const tokensByMember = new Map<string, number>();
        const stepsByMember = new Map<string, number>();
        for (const u of snap.memberUsage) {
          tokensByMember.set(u.memberId, u.totalTokens);
          stepsByMember.set(u.memberId, u.stepCount);
        }

        // Per-member task title (in-progress task wins, else first) — preserves
        // the roster's `name · task` across the members-array replace below,
        // matching the seed-from-output value.
        const taskTitleByMember = new Map<string, string>();
        for (const tk of snap.tasks) {
          if (!tk.assignedTo) continue;
          if (tk.status === "in_progress" || !taskTitleByMember.has(tk.assignedTo)) {
            taskTitleByMember.set(tk.assignedTo, tk.title);
          }
        }

        // Recompute name-based dependsOn from the task graph. Snapshot tasks
        // carry id-based `dependencies`; map each dependency task → its assignee
        // member name so the roster can show "waits on X" the same as the
        // seed-from-output path (which had names directly). The members-array
        // replace below would otherwise wipe the seeded dependsOn.
        const memberIdToName = new Map(snap.members.map((m) => [m.id, m.name]));
        const taskById = new Map(snap.tasks.map((tk) => [tk.id, tk]));
        const dependsOnByMember = new Map<string, string[]>();
        for (const tk of snap.tasks) {
          if (!tk.assignedTo) continue;
          const names = (tk.dependencies ?? [])
            .map((depId) => taskById.get(depId)?.assignedTo)
            .map((depMemberId) => (depMemberId ? memberIdToName.get(depMemberId) : undefined))
            .filter((n): n is string => !!n);
          if (names.length === 0) continue;
          const merged = new Set([...(dependsOnByMember.get(tk.assignedTo) ?? []), ...names]);
          dependsOnByMember.set(tk.assignedTo, [...merged]);
        }

        // The team_create output's name-based dependsOn (applied by seedTeamFromOutput)
        // is the authoritative DAG declaration. The task-graph reconstruction above is
        // only a fallback for cold-opens where the output was compacted (members
        // dropped). It must NOT clobber a correct seeded value with an empty result
        // when the snapshot's task rows carry no dependency edges (e.g. teams created
        // before task dependencies were persisted, or any reconstruction miss) — that
        // collapses the whole DAG into one "parallel" wave.
        const seededDependsOn = new Map(
          (useTeamStore.getState().teams[teamId]?.members ?? []).map((m) => [m.id, m.dependsOn]),
        );

        updateTeam(
          teamId,
          {
            status: snap.team.status as "active" | "completed" | "aborted",
            // Authoritative creation time from the DB. The team_create tool output
            // gets compacted to `{ name, memberCount }` (createdAt dropped), so the
            // seed path can only fall back to Date.now() on a refreshed/compacted
            // conversation — restore the real birth time here so "created X ago"
            // stays stable across refreshes instead of resetting to "just now".
            createdAt: snap.team.createdAt,
            members: snap.members.map((m) => ({
              id: m.id,
              name: m.name,
              agentType: m.agentType,
              status: m.status as TeamMemberState["status"],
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
              assignedTo: task.assignedTo,
              resultSummary: task.result?.summary,
              failureReason: task.failureReason,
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
      })
      .catch((err) => {
        // eslint-disable-next-line no-console
        console.warn("team snapshot hydration failed", { teamId, err });
      });
  }, [enabled, output, toolCallId, updateTeam, addTask, replaceMemberParts, teamClient]);
}
