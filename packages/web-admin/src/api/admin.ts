import type {
  AdminCreateMcpServerInput,
  AdminCreateUserInput,
  AdminMcpTestResult,
  AdminSystemMcpServer,
  AdminSystemSkill,
  AdminTaskUsageOverview,
  AdminTestMcpServerInput,
  AdminUpdateMcpServerInput,
  AdminUsersQuery,
  AppSettings,
  EvaluationOverview,
  EvaluationSignal,
  EvaluationSource,
  EvaluationTaskList,
  EvaluationVersionTaskList,
  SkillDetail,
  SkillMetaPatch,
  SkillSyncResult,
  SkillSyncStatus,
  StudioDocument,
  StudioPreviewResult,
  TaskEvalResult,
  TaskEvaluationSnapshot,
  TaskLoadout,
  TaskRunEvalDetail,
  UpdateAppSettingsInput,
} from "@aibuddy/common";
import type { RequestFn } from "@aibuddy/app/api/request";
import type {
  AdminActivitySummary,
  AdminAnalyticsAgentUsage,
  AdminAnalyticsDailyTrend,
  AdminAnalyticsModelDistribution,
  AdminAnalyticsPeriod,
  AdminAnalyticsSummary,
  AdminAnalyticsTokenPoint,
  AdminAnalyticsTopUser,
  AdminInvitationCode,
  AdminScheduleListItem,
  AdminScheduleRunsByDay,
  AdminSchedulesQuery,
  AdminScheduleStats,
  AdminSessionItem,
  AdminSubagentRun,
  AdminTaskContext,
  AdminTaskDetail,
  AdminTaskListItem,
  AdminTaskRunsByDay,
  AdminTasksQuery,
  AdminTaskStats,
  AdminTaskStep,
  AdminUserCredits,
  AdminUserItem,
  PaginatedResult,
} from "@aibuddy/web-admin/contracts/admin.contract";

import type { AdminClient } from "../contracts/admin.contract";

export function createAdminModule(request: RequestFn) {
  return {
    // Users
    createUser: (data: AdminCreateUserInput) =>
      request<{ id: string }>("/api/admin/users", { method: "POST", body: JSON.stringify(data) }),
    listUsers: (params?: Partial<AdminUsersQuery>) => {
      const qs = new URLSearchParams();
      if (params?.page) qs.set("page", String(params.page));
      if (params?.pageSize) qs.set("pageSize", String(params.pageSize));
      if (params?.search) qs.set("search", params.search);
      if (params?.role) qs.set("role", params.role);
      if (params?.sortBy) qs.set("sortBy", params.sortBy);
      if (params?.sortOrder) qs.set("sortOrder", params.sortOrder);
      const query = qs.toString() ? `?${qs}` : "";
      return request<PaginatedResult<AdminUserItem>>(`/api/admin/users${query}`);
    },

    updateUser: (id: string, data: { name?: string; isVerified?: boolean; roles?: string[]; tier?: string }) =>
      request<void>(`/api/admin/users/${id}`, { method: "PATCH", body: JSON.stringify(data) }),
    getUser: (id: string) => request<AdminUserItem>(`/api/admin/users/${id}`),

    // User detail — sessions / credits / activity
    listUserSessions: (id: string, page = 1, pageSize = 20) =>
      request<PaginatedResult<AdminSessionItem>>(`/api/admin/users/${id}/sessions?page=${page}&pageSize=${pageSize}`),
    revokeUserSession: (id: string, sessionId: string) =>
      request<void>(`/api/admin/users/${id}/sessions/${sessionId}`, { method: "DELETE" }),
    revokeAllUserSessions: (id: string) =>
      request<{ revoked: number }>(`/api/admin/users/${id}/sessions`, { method: "DELETE" }),
    getUserCredits: (id: string, page = 1, pageSize = 20) =>
      request<AdminUserCredits>(`/api/admin/users/${id}/credits?page=${page}&pageSize=${pageSize}`),
    adjustUserCredits: (id: string, data: { amount: number; description: string }) =>
      request<{ credits: number }>(`/api/admin/users/${id}/credits`, {
        method: "POST",
        body: JSON.stringify(data),
      }),
    getUserActivitySummary: (id: string, page = 1, pageSize = 10) =>
      request<AdminActivitySummary>(`/api/admin/users/${id}/activity-summary?page=${page}&pageSize=${pageSize}`),

    // Models
    listModels: () => request<unknown[]>("/api/admin/models"),
    createModel: (data: Record<string, unknown>) =>
      request<{ id: string; slug: string; name: string }>("/api/admin/models", {
        method: "POST",
        body: JSON.stringify(data),
      }),
    updateModel: (id: string, data: Record<string, unknown>) =>
      request<{ id: string; slug: string; name: string }>(`/api/admin/models/${id}`, {
        method: "PATCH",
        body: JSON.stringify(data),
      }),
    deleteModel: (id: string) => request<void>(`/api/admin/models/${id}`, { method: "DELETE" }),
    lookupModel: (openRouterId: string) => {
      const qs = new URLSearchParams({ id: openRouterId });
      return request<Record<string, unknown>>(`/api/admin/models/lookup?${qs}`);
    },

    // Tier Configs
    listTierConfigs: () => request<unknown[]>("/api/admin/tier-configs"),
    updateTierConfig: (tier: string, data: Record<string, unknown>) =>
      request<void>(`/api/admin/tier-configs/${tier}`, { method: "PATCH", body: JSON.stringify(data) }),

    // Global app settings
    getSettings: () => request<AppSettings>("/api/admin/settings"),
    updateSettings: (data: UpdateAppSettingsInput) =>
      request<AppSettings>("/api/admin/settings", { method: "PATCH", body: JSON.stringify(data) }),

    // Invitation Codes
    listInvitationCodes: () => request<AdminInvitationCode[]>("/api/admin/invitation-codes"),
    createInvitationCodes: (data: {
      count: number;
      type?: string;
      maxUses?: number;
      expiresAt?: string;
      note?: string;
    }) => request<unknown[]>("/api/admin/invitation-codes", { method: "POST", body: JSON.stringify(data) }),
    updateInvitationCode: (id: string, data: { isActive?: boolean; note?: string }) =>
      request<void>(`/api/admin/invitation-codes/${id}`, { method: "PATCH", body: JSON.stringify(data) }),

    // Credits
    adjustCredits: (data: { userId: string; amount: number; description: string }) =>
      request<{ credits: number }>("/api/admin/credits", { method: "POST", body: JSON.stringify(data) }),

    // Subscriptions
    setSubscription: (data: { userId: string; tier: string; source?: string; expiresAt?: string }) =>
      request<void>("/api/admin/subscriptions", { method: "PATCH", body: JSON.stringify(data) }),

    // MCP Servers (system)
    testSystemMcpServer: (data: AdminTestMcpServerInput) =>
      request<AdminMcpTestResult>("/api/admin/mcp-servers/test", { method: "POST", body: JSON.stringify(data) }),
    listSystemMcpServers: () => request<AdminSystemMcpServer[]>("/api/admin/mcp-servers"),
    createSystemMcpServer: (data: AdminCreateMcpServerInput) =>
      request<{ id: string; name: string }>("/api/admin/mcp-servers", {
        method: "POST",
        body: JSON.stringify(data),
      }),
    updateSystemMcpServer: (id: string, data: AdminUpdateMcpServerInput) =>
      request<void>(`/api/admin/mcp-servers/${id}`, { method: "PATCH", body: JSON.stringify(data) }),

    // Schedules (oversight)
    listSchedules: (params?: AdminSchedulesQuery) => {
      const qs = new URLSearchParams();
      if (params?.page) qs.set("page", String(params.page));
      if (params?.pageSize) qs.set("pageSize", String(params.pageSize));
      if (params?.search) qs.set("search", params.search);
      if (params?.enabled !== undefined) qs.set("enabled", String(params.enabled));
      if (params?.status) qs.set("status", params.status);
      if (params?.kind) qs.set("kind", params.kind);
      if (params?.stuck) qs.set("stuck", "true");
      const query = qs.toString() ? `?${qs}` : "";
      return request<PaginatedResult<AdminScheduleListItem>>(`/api/admin/schedules${query}`);
    },
    getScheduleStats: () => request<AdminScheduleStats>("/api/admin/schedules/stats"),
    getScheduleRunsByDay: (days: number) =>
      request<AdminScheduleRunsByDay[]>(`/api/admin/schedules/runs-by-day?days=${days}`),
    forceDisableSchedule: (id: string, reason?: string) =>
      request<void>(`/api/admin/schedules/${id}/force-disable`, {
        method: "POST",
        body: JSON.stringify({ reason }),
      }),

    // Tasks (oversight)
    listTasks: (params?: AdminTasksQuery) => {
      const qs = new URLSearchParams();
      if (params?.page) qs.set("page", String(params.page));
      if (params?.pageSize) qs.set("pageSize", String(params.pageSize));
      if (params?.search) qs.set("search", params.search);
      if (params?.status) qs.set("status", params.status);
      if (params?.scheduled) qs.set("scheduled", "true");
      const query = qs.toString() ? `?${qs}` : "";
      return request<PaginatedResult<AdminTaskListItem>>(`/api/admin/tasks${query}`);
    },
    getTaskStats: () => request<AdminTaskStats>("/api/admin/tasks/stats"),
    getTaskUsageOverview: (days: number) =>
      request<AdminTaskUsageOverview>(`/api/admin/tasks/usage-overview?days=${days}`),
    getTaskRunsByDay: (days: number) => request<AdminTaskRunsByDay[]>(`/api/admin/tasks/runs-by-day?days=${days}`),
    getTaskDetail: (id: string) => request<AdminTaskDetail>(`/api/admin/tasks/${id}`),
    getTaskSteps: (id: string) => request<AdminTaskStep[]>(`/api/admin/tasks/${id}/steps`),
    getTaskSubagents: (id: string) => request<AdminSubagentRun[]>(`/api/admin/tasks/${id}/subagents`),
    getTaskLoadout: (id: string) => request<TaskLoadout>(`/api/admin/tasks/${id}/loadout`),
    getTaskContext: (id: string, step?: number) =>
      request<AdminTaskContext>(`/api/admin/tasks/${id}/context${step != null ? `?step=${step}` : ""}`),
    forceAbortTask: (id: string, reason?: string) =>
      request<void>(`/api/admin/tasks/${id}/force-abort`, {
        method: "POST",
        body: JSON.stringify({ reason }),
      }),
    requestTaskJudge: (id: string) => request<TaskEvalResult>(`/api/admin/tasks/${id}/judge`, { method: "POST" }),
    setTaskBenchmark: (id: string, value: boolean) =>
      request<void>(`/api/admin/tasks/${id}/benchmark`, { method: "POST", body: JSON.stringify({ benchmark: value }) }),

    // Evaluations
    getEvaluationOverview: (params: { days: number; source: EvaluationSource }) =>
      request<EvaluationOverview>(`/api/admin/evaluations/overview?days=${params.days}&source=${params.source}`),
    listEvaluationTasks: (params: { days: number; source: EvaluationSource; signal: EvaluationSignal }) =>
      request<EvaluationTaskList>(
        `/api/admin/evaluations/tasks?days=${params.days}&source=${params.source}&signal=${params.signal}`,
      ),
    listTasksByVersion: (params: {
      days: number;
      source: EvaluationSource;
      configHash: string;
      modelSlug?: string;
    }) => {
      const qs = new URLSearchParams({
        days: String(params.days),
        source: params.source,
        configHash: params.configHash,
        ...(params.modelSlug ? { modelSlug: params.modelSlug } : {}),
      });
      return request<EvaluationVersionTaskList>(`/api/admin/evaluations/tasks/by-version?${qs}`);
    },
    judgeTasksBatch: () => request<{ queued: number }>("/api/admin/tasks/judge-batch", { method: "POST" }),
    getTaskEvaluationEvidence: (taskId: string) =>
      request<TaskEvaluationSnapshot>(`/api/admin/tasks/${taskId}/evaluation-evidence`),
    getTaskRunEval: (taskId: string) => request<TaskRunEvalDetail | null>(`/api/admin/tasks/${taskId}/run-eval`),
    requestTaskRunJudge: (taskId: string) =>
      request<{ status: "queued" | "pending" | "exists" }>(`/api/admin/tasks/${taskId}/run-eval`, { method: "POST" }),

    // System skills
    listSystemSkills: () => request<AdminSystemSkill[]>("/api/admin/skills"),
    getSystemSkillDetail: (name: string) => request<SkillDetail>(`/api/admin/skills/${encodeURIComponent(name)}`),
    getSystemSkillFile: (name: string, filePath: string) =>
      request<{ path: string; content: string }>(
        `/api/admin/skills/${encodeURIComponent(name)}/file?path=${encodeURIComponent(filePath)}`,
      ),
    uploadSystemSkill: (file: File) => {
      const form = new FormData();
      form.append("file", file);
      return request<{ name: string }>("/api/admin/skills/upload", { method: "POST", body: form });
    },
    deleteSystemSkill: (name: string) =>
      request<void>(`/api/admin/skills/${encodeURIComponent(name)}`, { method: "DELETE" }),
    toggleSystemSkillEnabled: (name: string, enabled: boolean) =>
      request<{ name: string; enabled: boolean }>(`/api/admin/skills/${encodeURIComponent(name)}`, {
        method: "PATCH",
        body: JSON.stringify({ enabled }),
      }),
    refreshSystemSkillCache: () => request<{ ok: true }>("/api/admin/skills/refresh-cache", { method: "POST" }),
    getSkillSyncStatus: () => request<SkillSyncStatus>("/api/admin/skills/sync"),
    alignSkillSync: () => request<SkillSyncResult>("/api/admin/skills/sync/align", { method: "POST" }),
    setSkillCover: (name: string, file: File) => {
      const form = new FormData();
      form.append("file", file);
      return request<{ coverImageUrl: string }>(`/api/admin/skills/${encodeURIComponent(name)}/cover`, {
        method: "PATCH",
        body: form,
      });
    },
    removeSkillCover: (name: string) =>
      request<void>(`/api/admin/skills/${encodeURIComponent(name)}/cover`, { method: "DELETE" }),
    updateSkillMeta: (name: string, patch: SkillMetaPatch) =>
      request<SkillDetail>(`/api/admin/skills/${encodeURIComponent(name)}/meta`, {
        method: "PATCH",
        body: JSON.stringify(patch),
      }),

    // Analytics
    getAnalyticsSummary: (period: AdminAnalyticsPeriod = "today") =>
      request<AdminAnalyticsSummary>(`/api/admin/analytics/summary?period=${period}`),
    getAnalyticsTokenTrend: (period: AdminAnalyticsPeriod = "today") =>
      request<AdminAnalyticsTokenPoint[]>(`/api/admin/analytics/token-trend?period=${period}`),
    getAnalyticsModelDistribution: (period: AdminAnalyticsPeriod = "today") =>
      request<AdminAnalyticsModelDistribution[]>(`/api/admin/analytics/model-distribution?period=${period}`),
    getAnalyticsTopUsers: (period: AdminAnalyticsPeriod = "today") =>
      request<AdminAnalyticsTopUser[]>(`/api/admin/analytics/top-users?period=${period}`),
    getAnalyticsDailyTrend: (period: AdminAnalyticsPeriod = "today") =>
      request<AdminAnalyticsDailyTrend[]>(`/api/admin/analytics/daily-trend?period=${period}`),
    getAnalyticsAgentUsage: (period: AdminAnalyticsPeriod = "today") =>
      request<AdminAnalyticsAgentUsage[]>(`/api/admin/analytics/agent-usage?period=${period}`),

    // Studio
    getStudio: (id: string) => request<StudioDocument>(`/api/admin/studio/${id}`),
    saveStudio: (id: string, input: Parameters<AdminClient["saveStudio"]>[1]) =>
      request<StudioDocument>(`/api/admin/studio/${id}`, { method: "PATCH", body: JSON.stringify(input) }),
    previewStudio: (id: string, input: Parameters<AdminClient["previewStudio"]>[1]) =>
      request<StudioPreviewResult>(`/api/admin/studio/${id}/preview`, { method: "POST", body: JSON.stringify(input) }),
    reviewStudio: (id: string, input: Parameters<AdminClient["reviewStudio"]>[1]) =>
      request<StudioDocument>(`/api/admin/studio/${id}/review`, { method: "POST", body: JSON.stringify(input) }),
    publishStudio: (id: string, input: Parameters<AdminClient["publishStudio"]>[1]) =>
      request<StudioDocument>(`/api/admin/studio/${id}/publish`, { method: "POST", body: JSON.stringify(input) }),
  };
}
