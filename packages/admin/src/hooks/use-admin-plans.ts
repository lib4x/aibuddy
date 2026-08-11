import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { useAdminClient } from "@aibuddy/web-admin/context/admin-clients";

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
