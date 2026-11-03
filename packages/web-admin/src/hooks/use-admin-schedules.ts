import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { useAdminClient } from "@aibuddy/web-admin/context/admin-clients";
import type { AdminSchedulesQuery } from "@aibuddy/web-admin/contracts/admin.contract";

// ---------------------------------------------------------------------------
// Schedules (oversight)
// ---------------------------------------------------------------------------

export function useAdminSchedules(params?: AdminSchedulesQuery, enabled = true) {
  const admin = useAdminClient();
  return useQuery({
    queryKey: ["admin", "schedules", params],
    placeholderData: keepPreviousData,
    queryFn: () => admin.listSchedules(params),
    enabled,
    refetchInterval: 30_000,
  });
}

export function useAdminScheduleStats() {
  const admin = useAdminClient();
  return useQuery({
    queryKey: ["admin", "schedules", "stats"],
    queryFn: () => admin.getScheduleStats(),
    refetchInterval: 30_000,
  });
}

export function useAdminScheduleRunsByDay(days: number, enabled = true) {
  const admin = useAdminClient();
  return useQuery({
    queryKey: ["admin", "schedules", "runsByDay", days],
    queryFn: () => admin.getScheduleRunsByDay(days),
    enabled,
    refetchInterval: 60_000,
    // Keep showing the previous range's data while the new one fetches —
    // avoids the chart blank-flash + height jump when toggling 7d/14d/30d.
    placeholderData: (prev) => prev,
  });
}

export function useAdminForceDisableSchedule() {
  const admin = useAdminClient();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, reason }: { id: string; reason?: string }) => admin.forceDisableSchedule(id, reason),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["admin", "schedules"] });
    },
  });
}
