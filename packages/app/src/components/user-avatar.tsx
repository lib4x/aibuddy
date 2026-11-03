import type { ComponentProps } from "react";

import { getDefaultUserAvatar, type UserAvatarIdentity } from "@/lib/default-user-avatar";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";

interface UserAvatarProps {
  user: UserAvatarIdentity & { avatar?: string | null };
  name: string;
  size?: ComponentProps<typeof Avatar>["size"];
  className?: string;
}

/** Shared user identity rendering: uploaded photo, stable portrait, then initials. */
export function UserAvatar({ user, name, size, className }: UserAvatarProps) {
  const source = user.avatar?.trim() || getDefaultUserAvatar(user);

  return (
    <Avatar size={size} className={className}>
      <AvatarImage src={source} alt="" />
      <AvatarFallback>{name.slice(0, 2).toUpperCase()}</AvatarFallback>
    </Avatar>
  );
}
