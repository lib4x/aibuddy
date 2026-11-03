import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { useAdminClient } from "@aibuddy/web-admin/context/admin-clients";
import type { AdminTaskDetail, AdminTasksQuery } from "@aibuddy/web-admin/contracts/admin.contract";

// ---------------------------------------------------------------------------
// Tasks (oversight)
// ---------------------------------------------------------------------------

export function useAdminTasks(params?: AdminTasksQuery) {
  const admin = useAdminClient();
  return useQuery({
    queryKey: ["admin", "tasks", params],
    placeholderData: keepPreviousData,
    queryFn: () => admin.listTasks(params),
  });
}

export function useAdminTaskStats() {
  const admin = useAdminClient();
  return useQuery({
    queryKey: ["admin", "tasks", "stats"],
    queryFn: () => admin.getTaskStats(),
    refetchInterval: 30_000,
  });
}

export function useAdminTaskUsageOverview(days: number, enabled = true) {
  const admin = useAdminClient();
  return useQuery({
    queryKey: ["admin", "tasks", "usageOverview", days],
    queryFn: () => admin.getTaskUsageOverview(days),
    enabled,
    refetchInterval: 60_000,
    placeholderData: keepPreviousData,
  });
}

export function useAdminTaskRunsByDay(days: number, enabled = true) {
  const admin = useAdminClient();
  return useQuery({
    queryKey: ["admin", "tasks", "runsByDay", days],
    queryFn: () => admin.getTaskRunsByDay(days),
    enabled,
    refetchInterval: 60_000,
    // Keep the previous range visible while the new one fetches — avoids the
    // chart blank-flash + height jump when toggling 7d/14d/30d.
    placeholderData: (prev) => prev,
  });
}

/** Single-task base detail (hero + overview tiles + tab-badge counts). Polls
 *  every 5s while the task is still active; stops once it lands terminal. */
export function useAdminTask(id: string) {
  const admin = useAdminClient();
  return useQuery({
    queryKey: ["admin", "tasks", "detail", id],
    queryFn: () => admin.getTaskDetail(id),
    refetchInterval: (q) => (q.state.data?.isActive ? 5_000 : false),
  });
}

/** Lazy per-step telemetry — only fires when `enabled` (the Steps tab is open).
 *  `poll` keeps it live (5s) while the tab is open AND the task is still active. */
export function useAdminTaskSteps(id: string, opts: { enabled: boolean; poll?: boolean }) {
  const admin = useAdminClient();
  return useQuery({
    queryKey: ["admin", "tasks", "steps", id],
    queryFn: () => admin.getTaskSteps(id),
    enabled: opts.enabled,
    refetchInterval: opts.enabled && opts.poll ? 5_000 : false,
  });
}

/** Lazy subagent runs — only fires when the Subagents tab is open. */
export function useAdminTaskSubagents(id: string, opts: { enabled: boolean; poll?: boolean }) {
  const admin = useAdminClient();
  return useQuery({
    queryKey: ["admin", "tasks", "subagents", id],
    queryFn: () => admin.getTaskSubagents(id),
    enabled: opts.enabled,
    refetchInterval: opts.enabled && opts.poll ? 5_000 : false,
  });
}

/** Lazy loadout — assembled system prompt + tool set; only fires when the Loadout tab is open. */
export function useAdminTaskLoadout(id: string, opts: { enabled: boolean; poll?: boolean }) {
  const admin = useAdminClient();
  return useQuery({
    queryKey: ["admin", "tasks", "loadout", id],
    queryFn: () => admin.getTaskLoadout(id),
    enabled: opts.enabled,
    refetchInterval: opts.enabled && opts.poll ? 5_000 : false,
  });
}

/** Lazy Context-tab data — raw-vs-compacted assembly. `step` time-travels the compaction
 *  cutoff (undefined = latest full state). Only fires when the tab is open; polls the latest
 *  view (no step) while the task is active. Keeps the prior view while the slider moves. */
export function useAdminTaskContext(id: string, opts: { enabled: boolean; poll?: boolean; step?: number }) {
  const admin = useAdminClient();
  return useQuery({
    queryKey: ["admin", "tasks", "context", id, opts.step ?? null],
    queryFn: () => admin.getTaskContext(id, opts.step),
    enabled: opts.enabled,
    refetchInterval: opts.enabled && opts.poll && opts.step == null ? 5_000 : false,
    placeholderData: (prev) => prev,
  });
}

export function useAdminForceAbortTask() {
  const admin = useAdminClient();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, reason }: { id: string; reason?: string }) => admin.forceAbortTask(id, reason),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["admin", "tasks"] });
    },
  });
}

/** Toggle the benchmark flag on a task. Patches the task detail cache on success. */
export function useSetTaskBenchmark() {
  const admin = useAdminClient();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, value }: { id: string; value: boolean }) => admin.setTaskBenchmark(id, value),
    onSuccess: (_, { id, value }) => {
      queryClient.setQueryData(["admin", "tasks", "detail", id], (old: AdminTaskDetail | undefined) =>
        old ? { ...old, isBenchmark: value } : old,
      );
    },
  });
}

/** On-demand LLM judge for a single finished task. Patches the task detail cache on success. */
export function useRequestTaskJudge() {
  const admin = useAdminClient();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => admin.requestTaskJudge(id),
    onSuccess: (evalResult, id) => {
      queryClient.setQueryData(["admin", "tasks", "detail", id], (old: AdminTaskDetail | undefined) =>
        old ? { ...old, evalResult } : old,
      );
    },
  });
}
