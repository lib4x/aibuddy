/**
 * Agent avatar — renders preset icon, image avatar, or initials fallback.
 *
 * Priority: preset icon (Lucide + color) → avatar (image URL) → name initials
 */

import { cn } from "@/lib/utils";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";

import { getAgentIconPreset, getIconColor } from "./agent-icon-presets";

export interface AgentAvatarProps {
  name: string | null;
  avatar?: string | null;
  emoji?: string | null;
  size?: "sm" | "default" | "lg";
  className?: string;
}

function getInitials(name: string | null): string {
  if (!name) return "AI";
  return name
    .split(" ")
    .map((n) => n[0])
    .join("")
    .slice(0, 2)
    .toUpperCase();
}

const ICON_SIZE: Record<string, string> = {
  sm: "size-3.5",
  default: "size-4",
  lg: "size-5",
};

export function AgentAvatar({ name, avatar, emoji, size = "default", className }: AgentAvatarProps) {
  const preset = getAgentIconPreset(emoji);
  const iconSize = ICON_SIZE[size] ?? ICON_SIZE.default;

  // Preset icon (Lucide + color)
  if (preset) {
    const color = getIconColor(preset.color);
    const IconComponent = preset.icon;
    return (
      <Avatar size={size} className={cn("rounded-md", color.bg, className)}>
        <AvatarFallback className={cn("rounded-md bg-transparent", color.fg)}>
          <IconComponent className={iconSize} />
        </AvatarFallback>
      </Avatar>
    );
  }

  // Image avatar
  if (avatar) {
    return (
      <Avatar size={size} className={cn("rounded-md", className)}>
        <AvatarImage src={avatar} alt={name ?? "Agent"} />
        <AvatarFallback className="bg-primary/15 text-primary rounded-md font-medium">
          {getInitials(name)}
        </AvatarFallback>
      </Avatar>
    );
  }

  // Initials fallback
  return (
    <Avatar size={size} className={cn("rounded-md", className)}>
      <AvatarFallback className="bg-primary/15 text-primary rounded-md font-medium">{getInitials(name)}</AvatarFallback>
    </Avatar>
  );
}
