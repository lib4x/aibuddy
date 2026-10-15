import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { hasAnyPermission, hasPermission, hasRole } from "@/lib/access";

import { clearAuthToken } from "../api/auth-token";
import { useAuthClient } from "../context/service-context";

export function useSession() {
  const auth = useAuthClient();
  return useQuery({
    queryKey: ["auth", "session"],
    queryFn: () => auth.getSession(),
    staleTime: 0,
    refetchInterval: 30_000,
    refetchOnWindowFocus: true,
    retry: false,
  });
}

/** True when the signed-in user has the `admin` role. Drives admin-only UI affordances. */
export function useIsAdmin(): boolean {
  const { data: user } = useSession();
  return hasRole(user, "admin");
}

/**
 * True when the signed-in user holds `key` (or a wildcard covering it).
 * Matches an exact key, its group wildcard (`users:*`), or superadmin (`*:*`).
 * Built-in admin retains full access; other roles require backend-supplied permissions.
 */
export function usePermission(key: string): boolean {
  const { data: user } = useSession();
  return hasPermission(user, key);
}

/** True when the user holds any of the given permission keys. */
export function useHasAnyPermission(keys: string[]): boolean {
  const { data: user } = useSession();
  return hasAnyPermission(user, keys);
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
        localStorage.removeItem("aibuddy:selectedModelId");
        localStorage.removeItem("aibuddy:selectedModelByTaskId");
        localStorage.removeItem("aibuddy:enabledMcpServerIds");
      }
    },
  });
}
