/**
 * Agent avatar — image with name-initials fallback.
 */

import { useEffect, useState } from "react";

import { getExpertAvatar, type ExpertAvatarIdentity } from "@/lib/expert-avatar";
import { cn } from "@/lib/utils";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";

export interface AgentAvatarProps {
  name: string | null;
  avatar?: string | null;
  agent?: ExpertAvatarIdentity;
  size?: "xs" | "sm" | "default" | "lg" | "xl";
  /**
   * "circle" (default): rounded-full — the app-wide identity shape for EVERY
   * avatar (catalogue, chat, team roster, sidebar, pickers). "square" (rounded-sm)
   * is retained as an option for the rare surface that wants a tile.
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
  agent,
  size = "default",
  shape = "circle",
  className,
  flat = false,
}: AgentAvatarProps) {
  const avatarSrc = getExpertAvatar(agent, avatar);
  const radiusCls = shape === "circle" ? "rounded-full" : "rounded-sm";
  // Only initials need a theme backing. A backing behind an image can show through
  // translucent source pixels as a colored fringe, especially after downscaling.
  const bgCls = flat ? "bg-primary/10" : "bg-primary";
  const fgCls = flat ? "text-primary" : "text-primary-foreground";

  // Crossfade the image in over the initials instead of the hard fallback→image swap
  // radix does by default (which "flashes" on slow networks). The initials show
  // instantly as the base layer; once the image decodes it fades in and the initials
  // fade out. A cached image resolves `complete` on mount → effectively instant.
  const [loaded, setLoaded] = useState(false);
  useEffect(() => setLoaded(false), [avatarSrc]);

  return (
    <Avatar size={size} className={cn(radiusCls, "overflow-visible", className)}>
      {/* Initials base layer — fades out once the image has arrived so it never shows
          through translucent PNG pixels. */}
      <AvatarFallback
        className={cn(
          "rounded-[inherit] font-medium transition-opacity duration-300",
          bgCls,
          fgCls,
          loaded && "opacity-0",
        )}
      >
        {getAgentInitials(name)}
      </AvatarFallback>
      {/* The image owns the only rounded edge; the root does not clip it again. */}
      {avatarSrc && (
        <img
          src={avatarSrc}
          alt={name ?? "Agent"}
          onLoad={() => setLoaded(true)}
          ref={(node) => {
            if (node?.complete && node.naturalWidth > 0) setLoaded(true);
          }}
          className={cn(
            "absolute inset-0 size-full rounded-[inherit] object-cover transition-opacity duration-300",
            loaded ? "opacity-100" : "opacity-0",
          )}
        />
      )}
    </Avatar>
  );
}
