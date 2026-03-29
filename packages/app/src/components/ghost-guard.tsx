import { useEffect } from "react";

import { useRouter } from "@/context/router-context";
import { useSession } from "@/hooks/use-auth";

interface GhostGuardProps {
  children: React.ReactNode;
}

/**
 * Reverse auth guard for public pages (login, signup, etc.).
 * If user is already authenticated, redirects to home or the returnUrl.
 */
export function GhostGuard({ children }: GhostGuardProps) {
  const { data: user, isLoading } = useSession();
  const { navigate, pathname } = useRouter();

  useEffect(() => {
    if (!isLoading && user) {
      const params = new URLSearchParams(window.location.search);
      const returnUrl = params.get("returnUrl");
      navigate(returnUrl ? decodeURIComponent(returnUrl) : "/tasks");
    }
  }, [user, isLoading, navigate]);

  if (isLoading || user) return null;

  return <>{children}</>;
}
