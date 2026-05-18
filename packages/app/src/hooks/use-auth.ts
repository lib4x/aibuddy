import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { clearAuthToken } from "../api/auth-token";
import { useAuthClient } from "../context/service-context";

export function useSession() {
  const auth = useAuthClient();
  return useQuery({
    queryKey: ["auth", "session"],
    queryFn: () => auth.getSession(),
    staleTime: 1000 * 60 * 5,
    retry: false,
  });
}

export function useLogin() {
  const auth = useAuthClient();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (credentials: { email: string; password: string }) => auth.login(credentials),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["auth", "session"] });
    },
  });
}

export function useRegister() {
  const auth = useAuthClient();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (data: { email: string; password: string; username?: string; name?: string }) => auth.register(data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["auth", "session"] });
    },
  });
}

export function useForgotPassword() {
  const auth = useAuthClient();
  return useMutation({
    mutationFn: (email: string) => auth.forgotPassword(email),
  });
}

export function useResetPassword() {
  const auth = useAuthClient();
  return useMutation({
    mutationFn: ({ token, password }: { token: string; password: string }) => auth.resetPassword(token, password),
  });
}

export function useLogout() {
  const auth = useAuthClient();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => auth.logout(),
    onSuccess: () => {
      clearAuthToken();
      queryClient.clear();
      if (typeof window !== "undefined") {
        localStorage.removeItem("zapvol:selectedModelId");
        localStorage.removeItem("zapvol:selectedModelByTaskId");
        localStorage.removeItem("zapvol:enabledMcpServerIds");
      }
    },
  });
}
