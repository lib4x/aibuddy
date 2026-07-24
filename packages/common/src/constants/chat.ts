export const CHAT_TYPES = ["direct", "group", "channel"] as const;
export type ChatType = (typeof CHAT_TYPES)[number];

export const CHANNEL_VISIBILITIES = ["public", "private"] as const;
export type ChannelVisibility = (typeof CHANNEL_VISIBILITIES)[number];

export const CHAT_MEMBER_ROLES = ["member", "admin", "owner"] as const;
export type ChatMemberRole = (typeof CHAT_MEMBER_ROLES)[number];

/** Roles allowed to perform admin actions (edit meta, manage members). */
export const CHAT_ADMIN_ROLES: ReadonlyArray<ChatMemberRole> = ["admin", "owner"];

export const CHAT_MEMBER_TYPES = ["user", "agent"] as const;
export type MemberType = (typeof CHAT_MEMBER_TYPES)[number];

export const CHAT_MESSAGE_STATUSES = ["completed", "streaming", "error", "cancelled"] as const;
export type MessageStatus = (typeof CHAT_MESSAGE_STATUSES)[number];

export const CHANNEL_SLUG_MAX_LENGTH = 80;
export const CHANNEL_SLUG_PATTERN = /^[a-z0-9][a-z0-9-_]*$/;

/**
 * Built-in platform agents — code-defined, NOT DB rows. Every channel implicitly
 * has a lead (its default responder) and a nudge (idle follow-up); they are part
 * of the platform's stable internal logic, not something an operator picks or
 * configures. The slugs remain the single source of truth for the frontend
 * member-picker filter (defensive: no DB agent should ever carry these slugs).
 */
export const BUILTIN_LEAD_SLUG = "lead" as const;
export const BUILTIN_NUDGE_SLUG = "nudge" as const;
/** Platform agents hidden from user-facing pickers. */
export const PLATFORM_AGENT_SLUGS: ReadonlyArray<string> = [BUILTIN_LEAD_SLUG, BUILTIN_NUDGE_SLUG];

/**
 * Code-defined system agent identity. Injected at routing / display time instead
 * of being seeded into the `agent` table. The ids are fixed synthetic UUIDs
 * (reserved, never produced by `gen_random_uuid()`); there is no DB foreign key
 * on message `senderId` / channel agent slots, so storing them is safe.
 */
export interface SystemAgentIdentity {
  id: string;
  slug: string;
  name: string;
  avatar: string | null;
  /** null → inherit the tier default model. */
  modelId: null;
  /** null → behavior comes from the built-in constitution + overlays. */
  instructions: null;
  /** null → inherit the full tier toolset. */
  tools: null;
}

/**
 * Official Miraptor logo mark (mirrors apps/web/public/favicon.svg). Encoded as a
 * portable base64 data-URI so the lead's avatar renders identically on web and
 * desktop without a served asset path. ASCII-only SVG → `btoa` is safe in both
 * the browser and Node (≥16).
 */
const MIRAPTOR_LOGO_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256" viewBox="0 0 256 256"><defs><linearGradient id="mfill" gradientUnits="userSpaceOnUse" x1="70" y1="0" x2="442" y2="0"><stop offset="0" stop-color="#3db5e6"/><stop offset="1" stop-color="#d8292f"/></linearGradient></defs><rect width="256" height="256" rx="56" fill="#0a0a0b"/><g transform="translate(46 58.2) scale(0.3694) translate(-34 -86)"><path d="M70 428 V122 L256 320 L442 122 V428" fill="none" stroke="url(#mfill)" stroke-width="72" stroke-linejoin="miter" stroke-linecap="butt"/><path d="M208 320 L256 456 L304 320 Z" fill="url(#mfill)"/></g></svg>`;
export const MIRAPTOR_AVATAR = `data:image/svg+xml;base64,${btoa(MIRAPTOR_LOGO_SVG)}`;

/** Built-in channel lead — every channel's default responder, branded "Miraptor". */
export const SYSTEM_LEAD_AGENT: SystemAgentIdentity = {
  id: "00000000-0000-4000-8000-000000000001",
  slug: BUILTIN_LEAD_SLUG,
  name: "Miraptor",
  avatar: MIRAPTOR_AVATAR,
  modelId: null,
  instructions: null,
  tools: null,
};

/** Built-in idle follow-up agent. */
export const SYSTEM_NUDGE_AGENT: SystemAgentIdentity = {
  id: "00000000-0000-4000-8000-000000000002",
  slug: BUILTIN_NUDGE_SLUG,
  name: "Nudge",
  avatar: null,
  modelId: null,
  instructions: null,
  tools: null,
};

const SYSTEM_AGENTS_BY_ID: ReadonlyMap<string, SystemAgentIdentity> = new Map([
  [SYSTEM_LEAD_AGENT.id, SYSTEM_LEAD_AGENT],
  [SYSTEM_NUDGE_AGENT.id, SYSTEM_NUDGE_AGENT],
]);

/**
 * Resolve a code-defined system agent by id. Used by display code (message
 * sender identity) to render Miraptor without the agent being a DB member.
 * Returns undefined for ordinary DB agents.
 */
export function findSystemAgent(id: string | null | undefined): SystemAgentIdentity | undefined {
  if (!id) return undefined;
  return SYSTEM_AGENTS_BY_ID.get(id);
}
