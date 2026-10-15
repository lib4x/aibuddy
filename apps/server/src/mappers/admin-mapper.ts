import type {
  account,
  invitationCode,
  invitationCodeUsage,
  model,
  rbacRole,
  rbacUserRole,
  tierConfig,
  user,
  userSubscription,
} from "@/db/schemas";

type UserRow = typeof user.$inferSelect;
type RoleRow = typeof rbacRole.$inferSelect;
type UserRoleGrantRow = typeof rbacUserRole.$inferSelect;
type SubscriptionRow = typeof userSubscription.$inferSelect;
type AccountRow = typeof account.$inferSelect;
type ModelRow = typeof model.$inferSelect;
type TierConfigRow = typeof tierConfig.$inferSelect;
type InvitationCodeRow = typeof invitationCode.$inferSelect;
type InvitationCodeUsageRow = typeof invitationCodeUsage.$inferSelect;

// ============================================================================
// Users
// ============================================================================

interface UserWithRelations extends UserRow {
  roleGrants?: (UserRoleGrantRow & { role: RoleRow })[];
  subscription?: SubscriptionRow | null;
  accounts?: AccountRow[];
}

export function toAdminUser(row: UserWithRelations, taskCount = 0) {
  return {
    id: row.id,
    email: row.email,
    username: row.username,
    name: row.name,
    avatar: row.image,
    isVerified: row.emailVerified,
    // role.id IS the code key (e.g. "admin", "user")
    roles: row.roleGrants?.map((m) => m.role.id) ?? [],
    tier: row.subscription?.tier ?? "free",
    authProvider: row.accounts?.[0]?.providerId ?? null,
    taskCount,
    createdAt: row.createdAt.toISOString(),
    lastLoginAt: row.lastLoginAt?.toISOString() ?? null,
  };
}

// ============================================================================
// Models
// ============================================================================

export function toAdminModel(row: ModelRow) {
  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    description: row.description,
    provider: row.provider,
    gatewayModelId: row.gatewayModelId,
    providers: row.providers,
    contextWindow: row.contextWindow,
    maxOutput: row.maxOutput,
    inputPrice: row.inputPrice,
    outputPrice: row.outputPrice,
    cacheWritePrice: row.cacheWritePrice,
    cacheReadPrice: row.cacheReadPrice,
    threshold: row.threshold,
    minTier: row.minTier,
    capabilities: row.capabilities,
    reasoningEffort: row.reasoningEffort,
    enabled: row.enabled,
    sortOrder: row.sortOrder,
  };
}

export function toAdminModelSummary(row: ModelRow) {
  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
  };
}

// ============================================================================
// Tier Configs
// ============================================================================

export function toAdminTierConfig(row: TierConfigRow) {
  return { ...row };
}

// ============================================================================
// Invitation Codes
// ============================================================================

interface InvitationCodeWithUsages extends InvitationCodeRow {
  usages?: InvitationCodeUsageRow[];
}

export function toAdminInvitationCode(row: InvitationCodeWithUsages) {
  return {
    id: row.id,
    code: row.code,
    type: row.type,
    maxUses: row.maxUses,
    currentUses: row.currentUses,
    expiresAt: row.expiresAt?.toISOString() ?? null,
    isActive: row.isActive,
    note: row.note,
    createdAt: row.createdAt.toISOString(),
    usageCount: row.usages?.length ?? 0,
  };
}

export function toAdminInvitationCodeSummary(row: InvitationCodeRow) {
  return {
    id: row.id,
    code: row.code,
    type: row.type,
    maxUses: row.maxUses,
    isActive: row.isActive,
  };
}
