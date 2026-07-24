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
  const radiusCls = shape === "circle" ? "rounded-full" : "rounded-sm";
  // The background lives on the Avatar ROOT so it backs BOTH the fallback initials AND any
  // transparent avatar image (opaque images cover it — no effect). It uses the app's primary
  // theme color so avatars stay on-theme and adapt to the active theme (mono → near-black,
  // colored themes → that hue). `flat` keeps a soft primary tint for dense lists (sidebar),
  // where a solid fill would fight row hover/active.
  const bgCls = flat ? "bg-primary/10" : "bg-primary";
  const fgCls = flat ? "text-primary" : "text-primary-foreground";

  return (
    // overflow-visible overrides the base Avatar's overflow-hidden. The image and the root's
    // own background each round their OWN corners (border-radius), so we don't need the overflow
    // clip to shape them — and dropping it removes Chrome's un-anti-aliased rounded overflow-clip,
    // which was the actual cause of the jagged corners showing the page behind the bg-primary.
    <Avatar size={size} className={cn(radiusCls, bgCls, "overflow-visible", className)}>
      {/* Explicit radius on the image (not relying on border-radius:inherit) so it self-rounds. */}
      {avatar && <AvatarImage src={avatar} alt={name ?? "Agent"} className={radiusCls} />}
      {/* bg-transparent lets the root's theme background show through behind the initials. */}
      <AvatarFallback className={cn(radiusCls, "bg-transparent font-medium", fgCls)}>
        {getAgentInitials(name)}
      </AvatarFallback>
    </Avatar>
  );
}
