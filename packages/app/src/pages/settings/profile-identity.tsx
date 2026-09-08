import type { UserTier } from "@aibuddy/common";

import { cn } from "@/lib/utils";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { useSubscription } from "@/hooks/queries/use-credit";
import { useSession } from "@/hooks/use-auth";

// Per-tier tint — mirrors the billing page's TIER_META (lite green / pro blue / ultra purple).
// Subtle: faint bg + colored text, so the tier reads as a premium accent, not a loud chip.
const TIER_BADGE: Record<UserTier, string> = {
  free: "bg-muted text-muted-foreground",
  lite: "bg-green-500/10 text-green-600 dark:text-green-500",
  pro: "bg-blue-500/10 text-blue-600 dark:text-blue-500",
  ultra: "bg-purple-500/10 text-purple-600 dark:text-purple-500",
};

/** Up to two uppercase initials from a display name. */
function initialsOf(name: string | null | undefined): string {
  const parts = (name ?? "").trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "U";
  return parts
    .slice(0, 2)
    .map((p) => p.charAt(0).toUpperCase())
    .join("");
}

/** Identity block: avatar on the left, display name + `@handle · tier` line to its right. */
export function ProfileIdentity() {
  const { data: user } = useSession();
  const { data: subscription } = useSubscription();

  return (
    <div className="flex items-center gap-4 py-1">
      <Avatar className="size-16 shrink-0 rounded-full">
        <AvatarImage src={user?.avatar ?? undefined} alt={user?.name ?? "User"} />
        <AvatarFallback className="bg-primary text-primary-foreground rounded-full text-lg">
          {initialsOf(user?.name)}
        </AvatarFallback>
      </Avatar>
      <div className="min-w-0 space-y-1">
        <h1 className="truncate text-xl font-semibold">{user?.name ?? user?.username ?? ""}</h1>
        <div className="text-muted-foreground flex items-center gap-2 text-sm">
          {user?.username && <span className="truncate">@{user.username}</span>}
          {subscription?.tier && (
            <>
              <span aria-hidden>·</span>
              <Badge variant="secondary" className={cn("border-transparent capitalize", TIER_BADGE[subscription.tier])}>
                {subscription.tier}
              </Badge>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
