/**
 * Agent avatar — image with name-initials fallback.
 */

import { cn } from "@/lib/utils";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";

export interface AgentAvatarProps {
  name: string | null;
  avatar?: string | null;
  size?: "sm" | "default" | "lg";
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

export function AgentAvatar({ name, avatar, size = "default", className, flat = false }: AgentAvatarProps) {
  const fallbackCls = flat ? "bg-primary/10 text-primary" : "bg-primary/15 text-primary";

  return (
    <Avatar size={size} className={cn("rounded-md", className)}>
      {avatar && <AvatarImage src={avatar} alt={name ?? "Agent"} />}
      <AvatarFallback className={cn("rounded-md font-medium", fallbackCls)}>{getAgentInitials(name)}</AvatarFallback>
    </Avatar>
  );
}
