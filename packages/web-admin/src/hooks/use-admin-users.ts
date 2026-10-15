import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import type { AdminCreateUserInput, AdminUsersQuery } from "@aibuddy/common";
import { useAdminClient } from "@aibuddy/web-admin/context/admin-clients";

// ---------------------------------------------------------------------------
// Users
// ---------------------------------------------------------------------------

export function useAdminUsers(params?: Partial<AdminUsersQuery>) {
  const admin = useAdminClient();
  const queryClient = useQueryClient();
  return useQuery({
    queryKey: ["admin", "users", params],
    placeholderData: keepPreviousData,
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
      void queryClient.invalidateQueries({ queryKey: ["rbac", "roles"] });
      void queryClient.invalidateQueries({ queryKey: ["auth", "session"] });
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

export function useAdminCreateUser() {
  const admin = useAdminClient();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: AdminCreateUserInput) => admin.createUser(input),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["admin", "users"] });
    },
    gcTime: 0,
  });
}
