import type { Gender } from "@aibuddy/common";

import defaultBoyAvatar from "@/assets/avatars/default-boy.webp";
import defaultGirlAvatar from "@/assets/avatars/default-girl.webp";

const DEFAULT_AVATARS = [defaultGirlAvatar, defaultBoyAvatar];

/**
 * Illustrated default avatar for a candidate — picked by `gender` when known,
 * otherwise a stable hash of the id (consistent per candidate, decorative only).
 * Shared by the talent-pool card and the resume header.
 */
export function candidateAvatar(gender: Gender | undefined, id: string): string {
  if (gender === "male") return defaultBoyAvatar;
  if (gender === "female") return defaultGirlAvatar;
  let sum = 0;
  for (let i = 0; i < id.length; i++) sum += id.charCodeAt(i);
  return DEFAULT_AVATARS[sum % DEFAULT_AVATARS.length];
}
