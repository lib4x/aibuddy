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
   * "square" (default): rounded-md — the app-wide identity shape for EVERY avatar
   * (chat, team roster, sidebar, pickers). Shows more of the source image than a circle's
   * ~14% corner crop, and keeps identity uniform (Slack-style). "circle" is retained as an
   * option but is no longer used for identity avatars.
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
