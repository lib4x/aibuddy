import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import type { CreateTaskInput, UpdateTaskInput } from "@zapvol/common";

import { useTaskService } from "../../context/service-context";

export function useTaskList(projectId?: string) {
  const task = useTaskService();
  // 不再轮询 —— lifecycle 转变由 server 通过 `task:event` WS 推送实时触发
  // invalidate(见 AppNotificationListener)。这里只 onMount 取一次,
  // 之后等失效 / mutation / WS 推送 触发 refetch。
  return useQuery({
    queryKey: ["task", "list", projectId],
    queryFn: () => task.list(projectId),
  });
}

export function useTask(id: string) {
  const task = useTaskService();
  return useQuery({
    queryKey: ["task", "detail", id],
    queryFn: () => task.get(id),
    enabled: !!id,
  });
}

export function useTaskMessages(id: string, options?: { limit?: number; afterSequence?: number }) {
  const task = useTaskService();
  return useQuery({
    queryKey: ["task", "messages", id, options],
    queryFn: () => task.getMessages(id, options),
    enabled: !!id,
    // gcTime: 0 — ensure fresh streamStatus on every mount (SPA navigation / refresh)
    gcTime: 0,
  });
}

export function useCreateTask() {
  const task = useTaskService();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (data: CreateTaskInput) => task.create(data),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["task", "list"] });
    },
  });
}

export function useUpdateTask() {
  const task = useTaskService();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, data }: { id: string; data: UpdateTaskInput }) => task.update(id, data),
    onSuccess: (_, { id }) => {
      void queryClient.invalidateQueries({ queryKey: ["task", "list"] });
      void queryClient.invalidateQueries({ queryKey: ["task", "detail", id] });
    },
  });
}

export function useRemoveTask() {
  const task = useTaskService();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => task.remove(id),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["task", "list"] });
    },
  });
}

export function useAbortTask() {
  const task = useTaskService();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => task.abort(id),
    onSuccess: (_, id) => {
      void queryClient.invalidateQueries({ queryKey: ["task", "detail", id] });
    },
  });
}

export function useStreamTask() {
  const task = useTaskService();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, content }: { id: string; content: string }) => task.stream(id, content),
    onSuccess: (_, { id }) => {
      void queryClient.invalidateQueries({ queryKey: ["task", "messages", id] });
      void queryClient.invalidateQueries({ queryKey: ["task", "detail", id] });
    },
  });
}
