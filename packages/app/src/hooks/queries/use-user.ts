import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { useUserService } from "../../context/service-context";

export function useUserProfile() {
  const user = useUserService();
  return useQuery({
    queryKey: ["user", "profile"],
    queryFn: () => user.getProfile(),
  });
}

export function useUpdateProfile() {
  const user = useUserService();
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
  const user = useUserService();
  return useMutation({
    mutationFn: (data: { currentPassword: string; newPassword: string }) => user.updatePassword(data),
  });
}

export function useUpdateAvatar() {
  const user = useUserService();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (avatar: string) => user.updateAvatar(avatar),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["user", "profile"] });
      void queryClient.invalidateQueries({ queryKey: ["auth", "session"] });
    },
  });
}
