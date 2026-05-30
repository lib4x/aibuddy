/**
 * Agent avatar — image with name-initials fallback.
 */

import { cn } from "@/lib/utils";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";

export interface AgentAvatarProps {
  name: string | null;
  avatar?: string | null;
  size?: "sm" | "default" | "lg";
  /**
   * "square" (default): rounded-md — neutral container shape for tokens/logos in lists.
   * "circle": rounded-full — person/agent identity. Image fills the circle and gets
   * masked at the corners by overflow-hidden; agreed tradeoff is that ~14% of the
   * source's corner pixels are clipped in exchange for a defined circular silhouette.
   */
  shape?: "square" | "circle";
  className?: string;
  /**
   * Neutral monochrome rendering for dense lists (sidebar, list rows) where
   * saturated avatar colors fight with row hover/active background.
   */
  flat?: boolean;
}

export function getAgentInitials(name: string | null): string {
  if (!name) return "AI";
  return name
    .split(" ")
    .map((n) => n[0])
    .join("")
    .slice(0, 2)
    .toUpperCase();
}

export function AgentAvatar({
  name,
  avatar,
  size = "default",
  shape = "square",
  className,
  flat = false,
}: AgentAvatarProps) {
  const fallbackCls = flat ? "bg-primary/10 text-primary" : "bg-primary/15 text-primary";
  const radiusCls = shape === "circle" ? "rounded-full" : "rounded-md";

  return (
    <Avatar size={size} className={cn(radiusCls, className)}>
      {avatar && <AvatarImage src={avatar} alt={name ?? "Agent"} />}
      <AvatarFallback className={cn(radiusCls, "font-medium", fallbackCls)}>{getAgentInitials(name)}</AvatarFallback>
    </Avatar>
  );
}
