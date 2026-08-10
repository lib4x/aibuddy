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

/** True when the signed-in user has the `admin` role. Drives admin-only UI affordances. */
export function useIsAdmin(): boolean {
  const { data: user } = useSession();
  return user?.roles?.some((r) => r.name === "admin") ?? false;
}

/**
 * True when the signed-in user holds `key` (or a wildcard covering it).
 * Matches an exact key, its group wildcard (`users:*`), or superadmin (`*:*`).
 * Falls back to "admin role → allowed" until the session carries effective
 * `permissions` from the backend.
 */
export function usePermission(key: string): boolean {
  const { data: user } = useSession();
  if (!user) return false;
  const perms = user.permissions;
  if (perms && perms.length > 0) {
    const group = key.split(":")[0];
    return perms.includes(key) || perms.includes(`${group}:*`) || perms.includes("*:*");
  }
  return user.roles?.some((r) => r.name === "admin") ?? false;
}

/** True when the user holds any of the given permission keys. */
export function useHasAnyPermission(keys: string[]): boolean {
  const { data: user } = useSession();
  if (!user) return false;
  const perms = user.permissions;
  if (perms && perms.length > 0) {
    if (perms.includes("*:*")) return true;
    return keys.some((key) => {
      const group = key.split(":")[0];
      return perms.includes(key) || perms.includes(`${group}:*`);
    });
  }
  return user.roles?.some((r) => r.name === "admin") ?? false;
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
