import type { ReactNode } from "react";

import { canAccess, type AccessRule } from "@/lib/access";
import { useSession } from "@/hooks/use-auth";
import { ForbiddenPage } from "@/pages/error/forbidden-page";

/**
 * Route-level access gate (L2 of the access model). Renders the page only when
 * the current user satisfies `rule`; otherwise renders an in-place 403.
 *
 * Runs INSIDE `AuthGuard`, so by the time this evaluates the user is already
 * authenticated (an unauthenticated visitor was redirected to `/login`). The
 * loading branch only covers the brief session-refetch window so a stale
 * `undefined` never flashes a false 403. A missing rule is a pass-through.
 *
 * UX only — the server's `h({ auth: [...] })` is the real boundary.
 */
export function RouteGate({ rule, children }: { rule?: AccessRule; children: ReactNode }) {
  const { data: user, isLoading } = useSession();

  if (!rule) return <>{children}</>;
  if (isLoading) {
    return (
      <div className="flex flex-1 items-center justify-center">
        <div className="border-primary h-8 w-8 animate-spin rounded-full border-2 border-t-transparent" />
      </div>
    );
  }
  if (!canAccess(user, rule)) return <ForbiddenPage />;
  return <>{children}</>;
}
