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
