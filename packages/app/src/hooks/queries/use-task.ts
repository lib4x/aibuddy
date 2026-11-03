import { useMemo } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import type {
  CreateTaskInput,
  MessageFeedback,
  TaskListQuery,
  TaskRatingInput,
  UpdateTaskInput,
} from "@aibuddy/common";

import { useTaskClient } from "../../context/service-context";
import type { TaskMessagesResult } from "../../contracts/task.contract";

export function useTaskList(options?: TaskListQuery) {
  const task = useTaskClient();
  // 不再轮询 —— lifecycle 转变由 server 通过 `task:event` WS 推送实时触发
  // invalidate(见 AppNotificationListener)。这里只 onMount 取一次,
  // 之后等失效 / mutation / WS 推送 触发 refetch。
  // options 进 queryKey ⇒ 不同 limit/offset 各自缓存;失效仍走 ["task","list"] 前缀匹配。
  return useQuery({
    queryKey: ["task", "list", options ?? null],
    queryFn: () => task.list(options),
  });
}

// Sidebar shows a capped window; the full backlog lives on the paginated /tasks/all
// page. Server-side pinned-first ordering means pinned tasks always land inside it.
const SIDEBAR_TASK_LIMIT = 20;

/**
 * Sidebar task-list projection — the shared source for every sidebar surface
 * (root nav + connected sidebar). Fetches the capped window, splits pinned vs.
 * recent, and reports whether more exist than the window shows (drives the
 * "All tasks" link). Keep this the single owner of the cap + split so the two
 * sidebar containers can't drift.
 */
export function useSidebarTasks() {
  const { data, isLoading } = useTaskList({ limit: SIDEBAR_TASK_LIMIT });
  const tasks = useMemo(() => data?.items ?? [], [data]);
  const pinnedTasks = useMemo(() => tasks.filter((t) => t.isPinned), [tasks]);
  const otherTasks = useMemo(() => tasks.filter((t) => !t.isPinned), [tasks]);
  const hasMore = (data?.total ?? 0) > tasks.length;
  return { tasks, pinnedTasks, otherTasks, hasMore, isLoading };
}

export function useTask(id: string) {
  const task = useTaskClient();
  return useQuery({
    queryKey: ["task", "detail", id],
    queryFn: () => task.get(id),
    enabled: !!id,
  });
}

/**
 * Read a `complete` deliverable's text content for panel preview. Enabled only
 * when both taskId + path are present (the panel passes path=null when no md
 * artifact is selected). Content is immutable once delivered, so cache long.
 */
export function useArtifactContent(taskId: string | undefined, path: string | null) {
  const task = useTaskClient();
  return useQuery({
    queryKey: ["task", "artifact", taskId, path],
    queryFn: () => task.readArtifact(taskId!, path!),
    enabled: !!taskId && !!path,
    staleTime: Infinity,
  });
}

export function useTaskMessages(id: string, options?: { limit?: number; afterSequence?: number }) {
  const task = useTaskClient();
  return useQuery({
    queryKey: ["task", "messages", id, options],
    queryFn: () => task.getMessages(id, options),
    enabled: !!id,
    // gcTime: 0 — ensure fresh streamStatus on every mount (SPA navigation / refresh)
    gcTime: 0,
  });
}

/**
 * Persist a 👍/👎 rating on an assistant message. The message footer drives the
 * instant visual toggle from its own local state; this hook writes it through
 * and patches the cached `getMessages` result so a remount (SPA navigation)
 * reflects the saved value without a refetch. The live useChat view holds its
 * own message copy, so we deliberately do NOT invalidate — no jarring reload.
 */
export function useSetMessageFeedback(taskId: string) {
  const task = useTaskClient();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ messageId, feedback }: { messageId: string; feedback: MessageFeedback | null }) =>
      task.setMessageFeedback(taskId, messageId, feedback),
    onSuccess: (_, { messageId, feedback }) => {
      queryClient.setQueriesData<TaskMessagesResult>({ queryKey: ["task", "messages", taskId] }, (prev) =>
        prev ? { ...prev, messages: prev.messages.map((m) => (m.id === messageId ? { ...m, feedback } : m)) } : prev,
      );
    },
  });
}

export function useCreateTask() {
  const task = useTaskClient();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (data: CreateTaskInput) => task.create(data),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["task", "list"] });
    },
  });
}

export function useUpdateTask() {
  const task = useTaskClient();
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
  const task = useTaskClient();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => task.remove(id),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["task", "list"] });
    },
  });
}

export function useAbortTask() {
  const task = useTaskClient();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => task.abort(id),
    onSuccess: (_, id) => {
      void queryClient.invalidateQueries({ queryKey: ["task", "detail", id] });
    },
  });
}

export function useStreamTask() {
  const task = useTaskClient();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, content }: { id: string; content: string }) => task.stream(id, content),
    onSuccess: (_, { id }) => {
      void queryClient.invalidateQueries({ queryKey: ["task", "messages", id] });
      void queryClient.invalidateQueries({ queryKey: ["task", "detail", id] });
    },
  });
}

/** Only polls while the overview is open; background ledger writes may arrive after task completion. */
export function useTaskCredits(taskId: string, enabled: boolean) {
  const task = useTaskClient();
  return useQuery({
    queryKey: ["task", "credits", taskId],
    queryFn: () => {
      if (!task.getCredits) throw new Error("Task billing is unavailable");
      return task.getCredits(taskId);
    },
    enabled: enabled && Boolean(task.getCredits),
    refetchInterval: enabled ? 5000 : false,
    staleTime: 0,
  });
}

export function useTaskOverview(taskId: string, enabled: boolean) {
  const task = useTaskClient();
  return useQuery({
    queryKey: ["task", "overview", taskId],
    queryFn: () => {
      if (!task.getOverview) throw new Error("Task overview is unavailable");
      return task.getOverview(taskId);
    },
    enabled: enabled && Boolean(task.getOverview),
    refetchInterval: enabled ? 5000 : false,
    staleTime: 0,
  });
}
export function useTaskRating(taskId: string) {
  const task = useTaskClient();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: TaskRatingInput | null) => {
      if (input) {
        if (!task.setRating) throw new Error("Task rating is unavailable");
        return task.setRating(taskId, input);
      }
      if (!task.clearRating) throw new Error("Task rating is unavailable");
      return task.clearRating(taskId);
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["task", "overview", taskId] }),
  });
}
