import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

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
