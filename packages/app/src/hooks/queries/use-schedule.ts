import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import type { CreateScheduleData, PreviewCronData, UpdateScheduleData } from "@/contracts/schedule.contract";

import { useScheduleService } from "../../context/service-context";

export function useScheduleList() {
  const schedule = useScheduleService();
  return useQuery({
    queryKey: ["schedule", "list"],
    queryFn: () => schedule.list(),
  });
}

export function useScheduleDetail(id: string | undefined) {
  const schedule = useScheduleService();
  return useQuery({
    queryKey: ["schedule", "detail", id],
    queryFn: () => schedule.get(id as string),
    enabled: !!id,
  });
}

export function useCreateSchedule() {
  const schedule = useScheduleService();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (data: CreateScheduleData) => schedule.create(data),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["schedule", "list"] });
    },
  });
}

export function useUpdateSchedule() {
  const schedule = useScheduleService();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, data }: { id: string; data: UpdateScheduleData }) => schedule.update(id, data),
    onSuccess: (_data, variables) => {
      void queryClient.invalidateQueries({ queryKey: ["schedule", "list"] });
      void queryClient.invalidateQueries({ queryKey: ["schedule", "detail", variables.id] });
    },
  });
}

export function useToggleSchedule() {
  const schedule = useScheduleService();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, enabled }: { id: string; enabled: boolean }) => schedule.toggle(id, enabled),
    onSuccess: (_data, variables) => {
      void queryClient.invalidateQueries({ queryKey: ["schedule", "list"] });
      void queryClient.invalidateQueries({ queryKey: ["schedule", "detail", variables.id] });
    },
  });
}

export function useRemoveSchedule() {
  const schedule = useScheduleService();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => schedule.remove(id),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["schedule", "list"] });
    },
  });
}

export function useRunScheduleNow() {
  const schedule = useScheduleService();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => schedule.runNow(id),
    onSuccess: (_data, id) => {
      void queryClient.invalidateQueries({ queryKey: ["schedule", "list"] });
      void queryClient.invalidateQueries({ queryKey: ["schedule", "detail", id] });
    },
  });
}

export function usePreviewCron() {
  const schedule = useScheduleService();
  return useMutation({
    mutationFn: (data: PreviewCronData) => schedule.preview(data),
  });
}

export function useScheduleRuns(id: string | undefined, options?: { limit?: number; offset?: number }) {
  const schedule = useScheduleService();
  return useQuery({
    queryKey: ["schedule", "runs", id, options?.limit ?? 50, options?.offset ?? 0],
    queryFn: () => schedule.listRuns(id as string, options),
    enabled: !!id,
  });
}
