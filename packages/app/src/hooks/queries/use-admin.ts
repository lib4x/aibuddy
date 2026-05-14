import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import type { AdminSchedulesQuery } from "@/contracts/admin.contract";

import { useAdminService } from "../../context/service-context";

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
  const admin = useAdminService();
  return useQuery({
    queryKey: ["admin", "users", params],
    queryFn: () => admin.listUsers(params),
  });
}

export function useAdminUpdateUser() {
  const admin = useAdminService();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      id,
      data,
    }: {
      id: string;
      data: { name?: string; isVerified?: boolean; roles?: string[]; tier?: string };
    }) => admin.updateUser(id, data),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["admin", "users"] });
    },
  });
}

// ---------------------------------------------------------------------------
// Models
// ---------------------------------------------------------------------------

export function useAdminModels() {
  const admin = useAdminService();
  return useQuery({
    queryKey: ["admin", "models"],
    queryFn: () => admin.listModels(),
  });
}

export function useAdminCreateModel() {
  const admin = useAdminService();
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
  const admin = useAdminService();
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
  const admin = useAdminService();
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
  const admin = useAdminService();
  return useMutation({
    mutationFn: (openRouterId: string) => admin.lookupModel(openRouterId),
  });
}

// ---------------------------------------------------------------------------
// Tier Configs
// ---------------------------------------------------------------------------

export function useAdminTierConfigs() {
  const admin = useAdminService();
  return useQuery({
    queryKey: ["admin", "tierConfigs"],
    queryFn: () => admin.listTierConfigs(),
  });
}

export function useAdminUpdateTierConfig() {
  const admin = useAdminService();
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
  const admin = useAdminService();
  return useQuery({
    queryKey: ["admin", "invitationCodes"],
    queryFn: () => admin.listInvitationCodes(),
  });
}

export function useAdminCreateInvitationCodes() {
  const admin = useAdminService();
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
  const admin = useAdminService();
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
  const admin = useAdminService();
  return useMutation({
    mutationFn: (data: { userId: string; amount: number; description: string }) => admin.adjustCredits(data),
  });
}

export function useAdminSetSubscription() {
  const admin = useAdminService();
  return useMutation({
    mutationFn: (data: { userId: string; tier: string; source?: string; expiresAt?: string }) =>
      admin.setSubscription(data),
  });
}

// ---------------------------------------------------------------------------
// MCP Servers (system)
// ---------------------------------------------------------------------------

export function useAdminSystemMcpServers() {
  const admin = useAdminService();
  return useQuery({
    queryKey: ["admin", "mcpServers"],
    queryFn: () => admin.listSystemMcpServers(),
  });
}

export function useAdminCreateSystemMcpServer() {
  const admin = useAdminService();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (data: Record<string, unknown>) => admin.createSystemMcpServer(data),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["admin", "mcpServers"] });
    },
  });
}

export function useAdminUpdateSystemMcpServer() {
  const admin = useAdminService();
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
  const admin = useAdminService();
  return useQuery({
    queryKey: ["admin", "schedules", params],
    queryFn: () => admin.listSchedules(params),
  });
}

export function useAdminScheduleStats() {
  const admin = useAdminService();
  return useQuery({
    queryKey: ["admin", "schedules", "stats"],
    queryFn: () => admin.getScheduleStats(),
    refetchInterval: 30_000,
  });
}

export function useAdminScheduleRunsByDay(days: number) {
  const admin = useAdminService();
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
  const admin = useAdminService();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, reason }: { id: string; reason?: string }) => admin.forceDisableSchedule(id, reason),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["admin", "schedules"] });
    },
  });
}

// ---------------------------------------------------------------------------
// System skills (admin-managed)
// ---------------------------------------------------------------------------

export function useAdminSystemSkills() {
  const admin = useAdminService();
  return useQuery({
    queryKey: ["admin", "skills"],
    queryFn: () => admin.listSystemSkills(),
  });
}

export function useAdminSystemSkillDetail(name: string | null) {
  const admin = useAdminService();
  return useQuery({
    queryKey: ["admin", "skills", "detail", name],
    queryFn: () => admin.getSystemSkillDetail(name!),
    enabled: Boolean(name),
  });
}

export function useAdminSystemSkillFile(name: string | null, filePath: string | null) {
  const admin = useAdminService();
  return useQuery({
    queryKey: ["admin", "skills", "file", name, filePath],
    queryFn: () => admin.getSystemSkillFile(name!, filePath!),
    enabled: Boolean(name && filePath),
  });
}

export function useAdminUploadSystemSkill() {
  const admin = useAdminService();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (file: File) => admin.uploadSystemSkill(file),
    onSuccess: () => {
      // System library changed — refresh both the admin list and the
      // end-user-facing skill list (so a freshly uploaded skill shows up in
      // /toolkit/skills immediately for any open session).
      void queryClient.invalidateQueries({ queryKey: ["admin", "skills"] });
      void queryClient.invalidateQueries({ queryKey: ["skill", "list"] });
    },
  });
}

export function useAdminDeleteSystemSkill() {
  const admin = useAdminService();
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
  const admin = useAdminService();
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
  const admin = useAdminService();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => admin.refreshSystemSkillCache(),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["admin", "skills"] });
      void queryClient.invalidateQueries({ queryKey: ["skill", "list"] });
    },
  });
}
