export type Platform = "web" | "desktop" | "both";

// ============================================================================
// User types
// ============================================================================

export interface User {
  id: string;
  email: string;
  username: string | null;
  name: string | null;
  avatar: string | null;
  isInvited: boolean;
  isVerified: boolean;
  roles: UserRole[];
  /**
   * Effective RBAC permission keys (union across the user's roles), e.g.
   * ["users:read", "tasks:*"]. Optional — populated once the backend resolves
   * permissions into the session; frontend gating falls back to role checks
   * until then. See `usePermission`.
   */
  permissions?: string[];
  primaryAuthMethod: "credentials" | "google" | "github";
}

export interface UserRole {
  id: string;
  name: string;
  displayName: string;
  level: number;
}

export interface UserProfile extends User {
  createdAt: string;
  lastLoginAt: string | null;
}

export interface PublicUser {
  id: string;
  username: string;
  name: string;
  avatar: string | null;
}

/** Lightweight user shape for invite-candidate search results. */
export interface UserSearchResult {
  id: string;
  name: string;
  email: string;
  username: string | null;
  avatar: string | null;
}

export interface JWTPayload {
  userId: string;
  email?: string;
  roles?: string[];
}

export interface OAuthData {
  provider: string;
  providerId: string;
  email: string;
  name?: string;
  image?: string;
}

// ============================================================================
// Re-exports
// ============================================================================

export * from "./api-key";
export * from "./mcp";
export * from "./result";
export * from "./task";
export * from "./memory";
export * from "./message";
export * from "./ai";
export * from "./project";
export * from "./chat";
export * from "./model";
export * from "./skill";
export * from "./sandbox";
export * from "./credit";
export * from "./subscription";
export * from "./tool";
export * from "./agent";
export * from "./agent-team";
export * from "./featured-scenario";
export * from "./agent-prompt";
export * from "./ai-text";
export * from "./kanban";
export * from "./ws";
export * from "./resource";
export * from "./team";
export * from "./schedule";
export * from "./preferences";
export * from "./delivery";
export * from "./knowledge";
export * from "./evaluation";
export * from "./rbac";
export * from "./workbench";
export * from "./talent";
export * from "./usage";
export * from "./setting";

export * from "./admin-task-usage";

export * from "./trigger";

export * from "./chat-wake-action";

export * from "./proactive";

export * from "./proactive-control";
