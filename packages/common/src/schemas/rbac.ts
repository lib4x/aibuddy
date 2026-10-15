import { z } from "zod";

// RBAC API-boundary validation. Shapes mirror the input types in types/rbac.ts.

export const permissionCategorySchema = z.enum(["access", "ai", "ops", "content"]);

// key prefix / role name: lowercase machine key.
const keyToken = z
  .string()
  .min(1)
  .regex(/^[a-z0-9_]+$/, "lowercase letters, digits and underscore only");

// full permission key, e.g. "users:read"
const permissionKey = z
  .string()
  .min(1)
  .regex(/^[a-z0-9_]+(:[a-z0-9_]+)+$/, "must look like resource:action");

// ── permission groups ────────────────────────────────────────────────────────
export const newPermissionGroupSchema = z.object({
  id: keyToken,
  name: z.string().min(1),
  route: z.string().min(1),
  category: permissionCategorySchema,
  description: z.string().nullish(),
  warn: z.string().nullish(),
});

export const permissionGroupUpdateSchema = z.object({
  name: z.string().min(1).optional(),
  route: z.string().min(1).optional(),
  category: permissionCategorySchema.optional(),
  description: z.string().nullish(),
  warn: z.string().nullish(),
});

// ── permissions ──────────────────────────────────────────────────────────────
export const newPermissionSchema = z.object({
  groupId: keyToken,
  // action suffix ("read") or full key ("users:read"); service composes the final key.
  key: z
    .string()
    .min(1)
    .regex(/^[a-z0-9_]+(:[a-z0-9_*]+)?$/, "invalid permission key"),
  name: z.string().min(1),
  description: z.string().nullish(),
});

export const permissionUpdateSchema = z.object({
  name: z.string().min(1).optional(),
  description: z.string().nullish(),
});

// ── roles ────────────────────────────────────────────────────────────────────
export const newRoleSchema = z.object({
  name: keyToken,
  displayName: z.string().min(1),
  description: z.string().nullish(),
  level: z.number().int().min(0).max(100).optional(),
  permissionKeys: z.array(permissionKey).optional(),
});

export const roleUpdateSchema = z.object({
  expectedVersion: z.string().datetime().optional(),
  displayName: z.string().min(1).optional(),
  description: z.string().nullish(),
  level: z.number().int().min(0).max(100).optional(),
  permissionKeys: z.array(permissionKey).optional(),
});

// ── orgs ─────────────────────────────────────────────────────────────────────
export const newOrgSchema = z.object({
  id: keyToken,
  name: z.string().min(1).max(120),
  parentId: keyToken.nullish(),
  sort: z.number().int().min(0).optional(),
});

export const orgUpdateSchema = z.object({
  name: z.string().min(1).max(120).optional(),
  parentId: keyToken.nullish(),
  sort: z.number().int().min(0).optional(),
});

// ── rules ─────────────────────────────────────────────────────────────────────
export const newRuleSchema = z.object({
  id: keyToken.optional(),
  name: z.string().min(1).max(120),
  orgId: z.string().min(1).max(64),
  includeChildren: z.boolean().optional(),
  roleId: z.string().min(1).max(64),
  excludedUserIds: z.array(z.string()).optional(),
});

export const ruleUpdateSchema = z.object({
  name: z.string().min(1).max(120).optional(),
  orgId: z.string().min(1).max(64).optional(),
  includeChildren: z.boolean().optional(),
  roleId: z.string().min(1).max(64).optional(),
  enabled: z.boolean().optional(),
  excludedUserIds: z.array(z.string()).optional(),
});

// ── audit log query ───────────────────────────────────────────────────────────
export const rbacAuditQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(50),
  actorId: z.string().optional(),
  targetType: z.string().optional(),
});

// ── HR sync inputs ────────────────────────────────────────────────────────────
export const hrJoinSchema = z.object({ userId: z.string().min(1) });
export const hrMoveSchema = z.object({ userId: z.string().min(1), newOrgId: z.string().min(1) });
export const hrDisableSchema = z.object({ userId: z.string().min(1) });

// ── change request / draft ────────────────────────────────────────────────────
export const rbacDraftSaveSchema = z.object({
  draft: z.unknown(),
  baseVersion: z.number().int().min(0),
});
export const rbacSubmitDraftSchema = z.object({
  reason: z.string().min(1).max(500),
  notifyUsers: z.boolean().optional(),
});
export const rbacChangeRequestQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(50).default(20),
  status: z.string().optional(),
});
export const rbacRejectSchema = z.object({
  reason: z.string().max(500).optional(),
});

// ── overview page query schemas ──────────────────────────────────────────────
export const rbacCheckQuerySchema = z.object({
  userId: z.string().min(1),
  permissionId: z.string().min(1),
});
export const rbacOrgTreeQuerySchema = z.object({
  parentId: z.string().optional(),
});

// ── Inferred input types (shared by server validation and client code) ──────

export type NewPermissionGroup = z.infer<typeof newPermissionGroupSchema>;
export type PermissionGroupUpdate = z.infer<typeof permissionGroupUpdateSchema>;
export type NewPermission = z.infer<typeof newPermissionSchema>;
export type PermissionUpdate = z.infer<typeof permissionUpdateSchema>;
export type NewRole = z.infer<typeof newRoleSchema>;
export type RoleUpdate = z.infer<typeof roleUpdateSchema>;
export type NewOrg = z.infer<typeof newOrgSchema>;
export type OrgUpdate = z.infer<typeof orgUpdateSchema>;
export type NewRbacRule = z.infer<typeof newRuleSchema>;
export type RuleUpdate = z.infer<typeof ruleUpdateSchema>;
export type RbacAuditQuery = z.infer<typeof rbacAuditQuerySchema>;
export type RbacDraftSave = z.infer<typeof rbacDraftSaveSchema>;
export type RbacSubmitDraft = z.infer<typeof rbacSubmitDraftSchema>;
export type RbacChangeRequestQuery = z.infer<typeof rbacChangeRequestQuerySchema>;
