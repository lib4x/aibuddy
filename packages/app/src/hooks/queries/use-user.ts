import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import type { Preferences } from "@aibuddy/common";

import { useUserClient } from "../../context/service-context";

export function useUserProfile() {
  const user = useUserClient();
  return useQuery({
    queryKey: ["user", "profile"],
    queryFn: () => user.getProfile(),
  });
}

export function useUpdateProfile() {
  const user = useUserClient();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (data: { name?: string; username?: string }) => user.updateProfile(data),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["user", "profile"] });
      void queryClient.invalidateQueries({ queryKey: ["auth", "session"] });
    },
  });
}

export function useUpdatePassword() {
  const user = useUserClient();
  return useMutation({
    mutationFn: (data: { currentPassword: string; newPassword: string }) => user.updatePassword(data),
  });
}

export function useUpdateAvatar() {
  const user = useUserClient();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (avatar: string) => user.updateAvatar(avatar),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["user", "profile"] });
      void queryClient.invalidateQueries({ queryKey: ["auth", "session"] });
    },
  });
}

export function useUserPreferences() {
  const user = useUserClient();
  return useQuery({
    queryKey: ["user", "preferences"],
    queryFn: () => user.getPreferences(),
  });
}

export function useSaveUserPreferences() {
  const user = useUserClient();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (preferences: Preferences) => user.savePreferences(preferences),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["user", "preferences"] });
    },
  });
}

export function useUserSearch(query: string) {
  const user = useUserClient();
  const trimmed = query.trim();
  return useQuery({
    queryKey: ["user", "search", trimmed],
    queryFn: () => user.searchUsers(trimmed),
    enabled: trimmed.length >= 2,
    staleTime: 30_000,
    placeholderData: (prev) => prev,
  });
}
