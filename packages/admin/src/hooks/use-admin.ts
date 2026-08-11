import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import type { AdminSchedulesQuery, AdminTasksQuery } from "@aibuddy/app/contracts/admin.contract";

import { useAdminClient } from "@aibuddy/app/context/service-context";

// ---------------------------------------------------------------------------
// Users
// ---------------------------------------------------------------------------

export function useAdminUsers(params?: {
  page?: number;
  pageSize?: number;
  search?: string;
  sortBy?: string;
  sortOrder?: string;
}) {
  const admin = useAdminClient();
  const queryClient = useQueryClient();
  return useQuery({
    queryKey: ["admin", "users", params],
    queryFn: async () => {
      const page = await admin.listUsers(params);
      // Pre-warm individual-user cache so clicking a row hits cache instantly
      // instead of refiring GET /api/admin/users/:id.
      for (const item of page.items) {
        queryClient.setQueryData(["admin", "user", item.id], item);
      }
      return page;
    },
  });
}

export function useAdminUpdateUser() {
  const admin = useAdminClient();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      id,
      data,
    }: {
      id: string;
      data: { name?: string; isVerified?: boolean; roles?: string[]; tier?: string };
    }) => admin.updateUser(id, data),
    onSuccess: (_data, vars) => {
      void queryClient.invalidateQueries({ queryKey: ["admin", "users"] });
      void queryClient.invalidateQueries({ queryKey: ["admin", "user", vars.id] });
    },
  });
}

// ---------------------------------------------------------------------------
// User detail — sessions / credits / activity
// ---------------------------------------------------------------------------

export function useAdminUser(id: string) {
  const admin = useAdminClient();
  return useQuery({
    queryKey: ["admin", "user", id],
    queryFn: () => admin.getUser(id),
  });
}

export function useAdminUserSessions(id: string, page = 1, pageSize = 20) {
  const admin = useAdminClient();
  return useQuery({
    queryKey: ["admin", "user", id, "sessions", page, pageSize],
    queryFn: () => admin.listUserSessions(id, page, pageSize),
  });
}

export function useAdminRevokeUserSession() {
  const admin = useAdminClient();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, sessionId }: { id: string; sessionId: string }) => admin.revokeUserSession(id, sessionId),
    onSuccess: (_data, vars) => {
      void queryClient.invalidateQueries({ queryKey: ["admin", "user", vars.id, "sessions"], exact: false });
    },
  });
}

export function useAdminRevokeAllUserSessions() {
  const admin = useAdminClient();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => admin.revokeAllUserSessions(id),
    onSuccess: (_data, id) => {
      void queryClient.invalidateQueries({ queryKey: ["admin", "user", id, "sessions"], exact: false });
    },
  });
}

export function useAdminUserCredits(id: string, page = 1, pageSize = 20) {
  const admin = useAdminClient();
  return useQuery({
    queryKey: ["admin", "user", id, "credits", page, pageSize],
    queryFn: () => admin.getUserCredits(id, page, pageSize),
  });
}

export function useAdminAdjustUserCredits() {
  const admin = useAdminClient();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, amount, description }: { id: string; amount: number; description: string }) =>
      admin.adjustUserCredits(id, { amount, description }),
    onSuccess: (_data, vars) => {
      void queryClient.invalidateQueries({ queryKey: ["admin", "user", vars.id, "credits"], exact: false });
    },
  });
}

export function useAdminUserActivitySummary(id: string, page = 1, pageSize = 10) {
  const admin = useAdminClient();
  return useQuery({
    queryKey: ["admin", "user", id, "activity", page, pageSize],
    queryFn: () => admin.getUserActivitySummary(id, page, pageSize),
  });
}

// ---------------------------------------------------------------------------
// Models
// ---------------------------------------------------------------------------

export function useAdminModels() {
  const admin = useAdminClient();
  return useQuery({
    queryKey: ["admin", "models"],
    queryFn: () => admin.listModels(),
  });
}

export function useAdminCreateModel() {
  const admin = useAdminClient();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (data: Record<string, unknown>) => admin.createModel(data),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["admin", "models"] });
      void queryClient.invalidateQueries({ queryKey: ["model", "list"] });
    },
  });
}

export function useAdminUpdateModel() {
  const admin = useAdminClient();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, data }: { id: string; data: Record<string, unknown> }) => admin.updateModel(id, data),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["admin", "models"] });
      void queryClient.invalidateQueries({ queryKey: ["model", "list"] });
    },
  });
}

export function useAdminDeleteModel() {
  const admin = useAdminClient();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => admin.deleteModel(id),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["admin", "models"] });
      void queryClient.invalidateQueries({ queryKey: ["model", "list"] });
    },
  });
}

export function useAdminLookupModel() {
  const admin = useAdminClient();
  return useMutation({
    mutationFn: (openRouterId: string) => admin.lookupModel(openRouterId),
  });
}

// ---------------------------------------------------------------------------
// Tier Configs
// ---------------------------------------------------------------------------

export function useAdminTierConfigs() {
  const admin = useAdminClient();
  return useQuery({
    queryKey: ["admin", "tierConfigs"],
    queryFn: () => admin.listTierConfigs(),
  });
}

export function useAdminUpdateTierConfig() {
  const admin = useAdminClient();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ tier, data }: { tier: string; data: Record<string, unknown> }) => admin.updateTierConfig(tier, data),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["admin", "tierConfigs"] });
    },
  });
}

// ---------------------------------------------------------------------------
// Invitation Codes
// ---------------------------------------------------------------------------

export function useAdminInvitationCodes() {
  const admin = useAdminClient();
  return useQuery({
    queryKey: ["admin", "invitationCodes"],
    queryFn: () => admin.listInvitationCodes(),
  });
}

export function useAdminCreateInvitationCodes() {
  const admin = useAdminClient();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (data: { count: number; type?: string; maxUses?: number; expiresAt?: string; note?: string }) =>
      admin.createInvitationCodes(data),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["admin", "invitationCodes"] });
    },
  });
}

export function useAdminUpdateInvitationCode() {
  const admin = useAdminClient();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, data }: { id: string; data: { isActive?: boolean; note?: string } }) =>
      admin.updateInvitationCode(id, data),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["admin", "invitationCodes"] });
    },
  });
}

// ---------------------------------------------------------------------------
// Credits & Subscriptions
// ---------------------------------------------------------------------------

export function useAdminAdjustCredits() {
  const admin = useAdminClient();
  return useMutation({
    mutationFn: (data: { userId: string; amount: number; description: string }) => admin.adjustCredits(data),
  });
}

export function useAdminSetSubscription() {
  const admin = useAdminClient();
  return useMutation({
    mutationFn: (data: { userId: string; tier: string; source?: string; expiresAt?: string }) =>
      admin.setSubscription(data),
  });
}

// ---------------------------------------------------------------------------
// MCP Servers (system)
// ---------------------------------------------------------------------------

export function useAdminSystemMcpServers() {
  const admin = useAdminClient();
  return useQuery({
    queryKey: ["admin", "mcpServers"],
    queryFn: () => admin.listSystemMcpServers(),
  });
}

export function useAdminCreateSystemMcpServer() {
  const admin = useAdminClient();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (data: Record<string, unknown>) => admin.createSystemMcpServer(data),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["admin", "mcpServers"] });
    },
  });
}

export function useAdminUpdateSystemMcpServer() {
  const admin = useAdminClient();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, data }: { id: string; data: Record<string, unknown> }) => admin.updateSystemMcpServer(id, data),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["admin", "mcpServers"] });
    },
  });
}

// ---------------------------------------------------------------------------
// Schedules (oversight)
// ---------------------------------------------------------------------------

export function useAdminSchedules(params?: AdminSchedulesQuery) {
  const admin = useAdminClient();
  return useQuery({
    queryKey: ["admin", "schedules", params],
    queryFn: () => admin.listSchedules(params),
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

export function useAdminScheduleRunsByDay(days: number) {
  const admin = useAdminClient();
  return useQuery({
    queryKey: ["admin", "schedules", "runsByDay", days],
    queryFn: () => admin.getScheduleRunsByDay(days),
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

// ---------------------------------------------------------------------------
// Tasks (oversight)
// ---------------------------------------------------------------------------

export function useAdminTasks(params?: AdminTasksQuery) {
  const admin = useAdminClient();
  return useQuery({
    queryKey: ["admin", "tasks", params],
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

export function useAdminTaskRunsByDay(days: number) {
  const admin = useAdminClient();
  return useQuery({
    queryKey: ["admin", "tasks", "runsByDay", days],
    queryFn: () => admin.getTaskRunsByDay(days),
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

// ---------------------------------------------------------------------------
// System skills (admin-managed)
// ---------------------------------------------------------------------------

export function useAdminSystemSkills() {
  const admin = useAdminClient();
  return useQuery({
    queryKey: ["admin", "skills"],
    queryFn: () => admin.listSystemSkills(),
  });
}

export function useAdminSystemSkillDetail(name: string | null) {
  const admin = useAdminClient();
  return useQuery({
    queryKey: ["admin", "skills", "detail", name],
    queryFn: () => admin.getSystemSkillDetail(name!),
    enabled: Boolean(name),
  });
}

export function useAdminSystemSkillFile(name: string | null, filePath: string | null) {
  const admin = useAdminClient();
  return useQuery({
    queryKey: ["admin", "skills", "file", name, filePath],
    queryFn: () => admin.getSystemSkillFile(name!, filePath!),
    enabled: Boolean(name && filePath),
  });
}

export function useAdminUploadSystemSkill() {
  const admin = useAdminClient();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (file: File) => admin.uploadSystemSkill(file),
    onSuccess: () => {
      // System library changed — refresh both the admin list and the
      // end-user-facing skill list (so a freshly uploaded skill shows up in
      // /settings/skills immediately for any open session).
      void queryClient.invalidateQueries({ queryKey: ["admin", "skills"] });
      void queryClient.invalidateQueries({ queryKey: ["skill", "list"] });
    },
  });
}

export function useAdminDeleteSystemSkill() {
  const admin = useAdminClient();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (name: string) => admin.deleteSystemSkill(name),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["admin", "skills"] });
      void queryClient.invalidateQueries({ queryKey: ["skill", "list"] });
    },
  });
}

/**
 * Global publish/unpublish toggle — storage untouched, only the
 * `system_skill_setting` row flips. End-user list refreshes so a freshly
 * unpublished skill disappears from any open session.
 */
export function useAdminToggleSystemSkill() {
  const admin = useAdminClient();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ name, enabled }: { name: string; enabled: boolean }) =>
      admin.toggleSystemSkillEnabled(name, enabled),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["admin", "skills"] });
      void queryClient.invalidateQueries({ queryKey: ["skill", "list"] });
    },
  });
}

/**
 * Force-refresh the skill metadata cache. Used after out-of-band updates to
 * the R2 prefix (CI publish, rclone, etc.) so end users don't have to wait
 * for the 24h TTL.
 */
export function useAdminRefreshSystemSkillCache() {
  const admin = useAdminClient();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => admin.refreshSystemSkillCache(),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["admin", "skills"] });
      void queryClient.invalidateQueries({ queryKey: ["skill", "list"] });
    },
  });
}

// ---------------------------------------------------------------------------
// Runtime monitoring
// ---------------------------------------------------------------------------

/**
 * Polls the runtime snapshot for the service-monitor page.
 *
 * `refetchInterval` is the page's refresh rate, not the data's freshness — the
 * server caches for ~2s, so polling faster only re-reads the same object. The
 * default is deliberately slower than that cache to keep the load floor low.
 *
 * `refetchIntervalInBackground` stays false: a forgotten open tab must not keep
 * polling forever, which is exactly how a monitoring page turns into a load source.
 */
export function useAdminMonitoring(options?: { refetchInterval?: number | false }) {
  const admin = useAdminClient();
  return useQuery({
    queryKey: ["admin", "monitoring"],
    queryFn: () => admin.getMonitoringSnapshot(),
    refetchInterval: options?.refetchInterval ?? 5_000,
    refetchIntervalInBackground: false,
    // Metrics are point-in-time; showing the previous poll while refetching keeps
    // the page from flashing empty every interval.
    placeholderData: (prev) => prev,
  });
}
