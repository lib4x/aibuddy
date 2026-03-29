import type { AdminInvitationCode, AdminUserItem, PaginatedResult } from "@/contracts/admin.contract";

import type { RequestFn } from "../request";

export function createAdminModule(request: RequestFn) {
  return {
    // Users
    listUsers: (params?: {
      page?: number;
      pageSize?: number;
      search?: string;
      sortBy?: string;
      sortOrder?: string;
    }) => {
      const qs = new URLSearchParams();
      if (params?.page) qs.set("page", String(params.page));
      if (params?.pageSize) qs.set("pageSize", String(params.pageSize));
      if (params?.search) qs.set("search", params.search);
      if (params?.sortBy) qs.set("sortBy", params.sortBy);
      if (params?.sortOrder) qs.set("sortOrder", params.sortOrder);
      const query = qs.toString() ? `?${qs}` : "";
      return request<PaginatedResult<AdminUserItem>>(`/api/admin/users${query}`);
    },

    updateUser: (id: string, data: { name?: string; isVerified?: boolean; roles?: string[]; tier?: string }) =>
      request<void>(`/api/admin/users/${id}`, { method: "PATCH", body: JSON.stringify(data) }),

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
    listSystemMcpServers: () => request<unknown[]>("/api/admin/mcp-servers"),
    createSystemMcpServer: (data: Record<string, unknown>) =>
      request<{ id: string; name: string }>("/api/admin/mcp-servers", {
        method: "POST",
        body: JSON.stringify(data),
      }),
    updateSystemMcpServer: (id: string, data: Record<string, unknown>) =>
      request<void>(`/api/admin/mcp-servers/${id}`, { method: "PATCH", body: JSON.stringify(data) }),
  };
}
