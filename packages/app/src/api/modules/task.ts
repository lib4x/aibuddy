import type {
  ArtifactContent,
  CreateTaskData,
  CreateTaskInput,
  MessageFeedback,
  TaskCreditSummary,
  TaskDetail,
  TaskListPage,
  TaskListQuery,
  TaskOverview,
  TaskRatingInput,
  UpdateTaskInput,
} from "@aibuddy/common";

import type { TaskMessagesResult } from "../../contracts/task.contract";
import type { RequestFn } from "../request";

export function createTaskModule(request: RequestFn) {
  return {
    getOverview: (id: string) => request<TaskOverview>(`/api/tasks/${id}/overview`),
    setRating: (id: string, input: TaskRatingInput) =>
      request<void>(`/api/tasks/${id}/rating`, { method: "PUT", body: JSON.stringify(input) }),
    clearRating: (id: string) => request<void>(`/api/tasks/${id}/rating`, { method: "DELETE" }),
    list: (options?: TaskListQuery) => {
      const params = new URLSearchParams();
      if (options?.projectId) params.set("projectId", options.projectId);
      if (options?.limit != null) params.set("limit", String(options.limit));
      if (options?.offset != null) params.set("offset", String(options.offset));
      const query = params.toString() ? `?${params}` : "";
      return request<TaskListPage>(`/api/tasks${query}`);
    },

    getCredits: (id: string) => request<TaskCreditSummary>(`/api/tasks/${id}/credits`),

    get: (id: string) => request<TaskDetail>(`/api/tasks/${id}`),

    create: (data: CreateTaskInput) =>
      request<CreateTaskData>("/api/tasks", {
        method: "POST",
        body: JSON.stringify(data),
      }),

    update: (id: string, data: UpdateTaskInput) =>
      request<TaskDetail>(`/api/tasks/${id}`, {
        method: "PATCH",
        body: JSON.stringify(data),
      }),

    remove: (id: string) => request<void>(`/api/tasks/${id}`, { method: "DELETE" }),

    getMessages: (id: string, options?: { limit?: number; afterSequence?: number }) => {
      const params = new URLSearchParams();
      if (options?.limit) params.set("limit", String(options.limit));
      if (options?.afterSequence) params.set("afterSequence", String(options.afterSequence));
      const query = params.toString() ? `?${params}` : "";
      return request<TaskMessagesResult>(`/api/tasks/${id}/messages${query}`);
    },

    setMessageFeedback: (id: string, messageId: string, feedback: MessageFeedback | null) =>
      request<void>(`/api/tasks/${id}/messages/${messageId}/feedback`, {
        method: "PATCH",
        body: JSON.stringify({ feedback }),
      }),

    abort: (id: string) => request<void>(`/api/tasks/${id}/abort`, { method: "POST" }),

    stream: (id: string, content: string) =>
      request<{ status: string; sequenceNumber: number }>(`/api/tasks/${id}/stream`, {
        method: "POST",
        body: JSON.stringify({ content }),
      }),

    readArtifact: (id: string, path: string) =>
      request<ArtifactContent>(`/api/tasks/${id}/artifact-content?path=${encodeURIComponent(path)}`),
  };
}
