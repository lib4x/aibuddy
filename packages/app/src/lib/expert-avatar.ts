import type { Agent } from "@aibuddy/common";

import dataAvatar from "@/assets/illustrations/avatars/data-aibuddy.webp";
import engineeringAvatar from "@/assets/illustrations/avatars/engineering-aibuddy.webp";
import generalAvatar from "@/assets/illustrations/avatars/general-aibuddy.webp";
import productAvatar from "@/assets/illustrations/avatars/product-aibuddy.webp";
import researchAvatar from "@/assets/illustrations/avatars/research-aibuddy.webp";
import writingAvatar from "@/assets/illustrations/avatars/writing-aibuddy.webp";

export type ExpertAvatarIdentity = Pick<Agent, "slug" | "ownerId">;

const AVATARS_BY_SLUG: Readonly<Record<string, string>> = {
  general: generalAvatar,
  research: researchAvatar,
  researcher: researchAvatar,
  writing: writingAvatar,
  "content-creator": writingAvatar,
  "data-analyst": dataAvatar,
  "product-manager": productAvatar,
  "frontend-engineer": engineeringAvatar,
};

// Match only the old bootstrap's generated SVG, not arbitrary uploaded artwork.
function isSeededAvatar(avatar: string): boolean {
  if (!avatar.startsWith("data:image/svg+xml,")) return false;
  try {
    const svg = decodeURIComponent(avatar.slice("data:image/svg+xml,".length));
    return (
      svg.startsWith("<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 80 80'>") &&
      svg.includes("<linearGradient id='g'") &&
      svg.includes("font-family='-apple-system,Segoe UI,sans-serif'")
    );
  } catch {
    return false;
  }
}

/** Presentation-only defaults: never persist bundled asset URLs to agent data. */
export function getExpertAvatar(
  identity: ExpertAvatarIdentity | undefined,
  avatar: string | null | undefined,
): string | null | undefined {
  if (!identity || identity.ownerId !== null) return avatar;
  if (avatar && !isSeededAvatar(avatar)) return avatar;
  return AVATARS_BY_SLUG[identity.slug] ?? avatar;
}
