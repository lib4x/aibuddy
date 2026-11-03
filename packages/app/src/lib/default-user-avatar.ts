import casualAvatar from "@/assets/illustrations/users/casual-aibuddy.webp";
import curlsAvatar from "@/assets/illustrations/users/curls-aibuddy.webp";
import glassesAvatar from "@/assets/illustrations/users/glasses-aibuddy.webp";
import wavesAvatar from "@/assets/illustrations/users/waves-aibuddy.webp";

export interface UserAvatarIdentity {
  id: string;
  email?: string | null;
}

// These identities come from the development seed, not from a user's roles.
const DEMO_AVATARS: Readonly<Record<string, string>> = {
  "admin@aibuddy.day": glassesAvatar,
  "user1@aibuddy.day": curlsAvatar,
  "user2@aibuddy.day": wavesAvatar,
  "guest@aibuddy.day": casualAvatar,
};

// Keep order stable: existing users retain their portrait across page reloads.
const DEFAULT_AVATARS = [glassesAvatar, curlsAvatar, wavesAvatar, casualAvatar] as const;

/** Local presentation fallback; never write bundled URLs into user profiles. */
export function getDefaultUserAvatar(user: UserAvatarIdentity): string {
  const demoAvatar = DEMO_AVATARS[user.email?.trim().toLowerCase() ?? ""];
  if (demoAvatar) return demoAvatar;

  let hash = 2166136261;
  for (let index = 0; index < user.id.length; index++) {
    hash = Math.imul(hash ^ user.id.charCodeAt(index), 16777619);
  }
  return DEFAULT_AVATARS[(hash >>> 0) % DEFAULT_AVATARS.length];
}
