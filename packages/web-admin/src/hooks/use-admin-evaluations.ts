import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import type { EvaluationSignal, EvaluationSource } from "@aibuddy/common";
import { useAdminClient } from "@aibuddy/web-admin/context/admin-clients";

// ---------------------------------------------------------------------------
// Evaluations
// ---------------------------------------------------------------------------

export function useAdminTaskEvaluationEvidence(taskId: string) {
  const admin = useAdminClient();
  return useQuery({
    queryKey: ["admin", "evaluations", "evidence", taskId],
    queryFn: () => admin.getTaskEvaluationEvidence(taskId),
    staleTime: 0,
    refetchInterval: 30_000,
  });
}

/** Rule-based agent quality overview. Day-grain aggregates — no polling, 5 min fresh. */
export function useAdminEvaluationOverview(days: number, source: EvaluationSource) {
  const admin = useAdminClient();
  return useQuery({
    queryKey: ["admin", "evaluations", "overview", days, source],
    queryFn: () => admin.getEvaluationOverview({ days, source }),
    staleTime: 5 * 60_000,
    // Keep the previous range/source visible while the next one fetches — no blank flash.
    placeholderData: (prev) => prev,
  });
}

/** Drill-down list behind one metric — fetched only while the drawer is open (`signal` set). */
export function useAdminEvaluationTasks(days: number, source: EvaluationSource, signal: EvaluationSignal | null) {
  const admin = useAdminClient();
  return useQuery({
    queryKey: ["admin", "evaluations", "tasks", days, source, signal],
    queryFn: () => admin.listEvaluationTasks({ days, source, signal: signal as EvaluationSignal }),
    enabled: signal != null,
    staleTime: 5 * 60_000,
  });
}

/** Drill-down list for a config version — fetched only while the drawer is open (`configHash` set). */
export function useAdminEvaluationTasksByVersion(
  days: number,
  source: EvaluationSource,
  configHash: string | null,
  modelSlug: string | null,
) {
  const admin = useAdminClient();
  return useQuery({
    queryKey: ["admin", "evaluations", "tasks-by-version", days, source, configHash, modelSlug],
    queryFn: () =>
      admin.listTasksByVersion({
        days,
        source,
        configHash: configHash as string,
        modelSlug: modelSlug ?? undefined,
      }),
    enabled: configHash != null,
    staleTime: 5 * 60_000,
  });
}

/** Deep run eval for a single task. Polls every 4s while status = "pending". */
export function useAdminTaskRunEval(taskId: string | null) {
  const admin = useAdminClient();
  return useQuery({
    queryKey: ["admin", "evaluations", "run", taskId],
    queryFn: () => admin.getTaskRunEval(taskId as string),
    enabled: taskId != null,
    staleTime: 0,
    refetchInterval: (query) => {
      const data = query.state.data;
      if (!data || data.status === "pending") return 4000;
      return false;
    },
  });
}

/** Trigger a deep run evaluation for a task; invalidates the run eval query on success. */
export function useRequestTaskRunJudge() {
  const admin = useAdminClient();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (taskId: string) => admin.requestTaskRunJudge(taskId),
    onSuccess: (_data, taskId) => {
      void qc.invalidateQueries({ queryKey: ["admin", "evaluations", "run", taskId] });
    },
  });
}

/** Fire-and-forget: enqueue judge eval for all unseen benchmark tasks. */
export function useAdminJudgeBatch() {
  const admin = useAdminClient();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => admin.judgeTasksBatch(),
    onSuccess: () => {
      // Invalidate overview so judge coverage updates after the batch settles.
      void qc.invalidateQueries({ queryKey: ["admin", "evaluations", "overview"] });
    },
  });
}
