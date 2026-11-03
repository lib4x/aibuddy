import { z } from "zod";

// RBAC API-boundary validation. Shapes mirror the input types in types/rbac.ts.

export const permissionCategorySchema = z.enum(["access", "ai", "ops", "content"]);

// key prefix / role name: lowercase machine key.
const keyToken = z
  .string()
  .min(1)
  .max(64)
  .regex(/^[a-z0-9][a-z0-9_-]*$/, "lowercase letters, digits, hyphen and underscore only");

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
  name: z.string().min(1).optional().describe(""),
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
export const rbacRoleTranslationSchema = z
  .object({
    name: z.string().trim().max(120).optional(),
    purpose: z.string().trim().max(240).optional(),
    description: z.string().trim().max(1000).optional(),
  })
  .strict();
export const rbacRoleTranslationsSchema = z
  .object({
    en: rbacRoleTranslationSchema.optional(),
    zh: rbacRoleTranslationSchema.optional(),
  })
  .strict();
export const newRoleSchema = z
  .object({
    translations: rbacRoleTranslationsSchema.optional(),
    purpose: z.string().trim().max(240).optional(),
    name: keyToken,
    displayName: z.string().trim().min(1).max(120),
    description: z.string().nullish(),
    level: z.number().int().min(0).max(100).optional(),
    permissionKeys: z.array(permissionKey).optional(),
  })
  .strict();

export const roleUpdateSchema = z
  .object({
    translations: rbacRoleTranslationsSchema.optional(),
    purpose: z.string().trim().max(240).optional(),
    configurationVersion: z.number().int().min(0).optional(),
    expectedVersion: z.string().datetime().optional(),
    displayName: z.string().min(1).optional(),
    description: z.string().nullish(),
    level: z.number().int().min(0).max(100).optional(),
    permissionKeys: z.array(permissionKey).optional(),
  })
  .strict();

// ── orgs ─────────────────────────────────────────────────────────────────────
export const newOrgSchema = z.object({
  id: keyToken,
  name: z.string().min(1).max(120),
  parentId: keyToken.nullish(),
  sort: z.number().int().min(0).max(32767).optional(),
});

export const orgUpdateSchema = z.object({
  name: z.string().min(1).max(120).optional(),
  parentId: keyToken.nullish(),
  sort: z.number().int().min(0).optional(),
  expectedVersion: z.number().int().min(0).optional(),
});

export const addOrgMemberSchema = z.object({
  userId: z.string().min(1),
});

// ── rules ─────────────────────────────────────────────────────────────────────
export const newRuleSchema = z.object({
  id: keyToken.optional(),
  name: z.string().trim().min(1).max(120),
  enabled: z.boolean().optional(),
  orgId: z.string().min(1).max(64),
  includeChildren: z.boolean().optional(),
  roleId: z.string().min(1).max(64),
  excludedUserIds: z.array(z.string()).optional(),
  expectedVersion: z.number().int().min(0).optional(),
});

export const ruleUpdateSchema = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  orgId: z.string().min(1).max(64).optional(),
  includeChildren: z.boolean().optional(),
  roleId: z.string().min(1).max(64).optional(),
  enabled: z.boolean().optional(),
  excludedUserIds: z.array(z.string()).optional(),
  expectedVersion: z.number().int().min(0).optional(),
});

export const rbacRulePreviewSchema = newRuleSchema.extend({
  ruleId: z.string().optional(),
  enabled: z.boolean().default(true),
});
export const rbacMembershipSchema = z.object({
  userIds: z.array(z.string().min(1)).min(1).max(100),
  sourceOrgId: z.string().optional(),
  targetOrgId: z.string().optional(),
  mode: z.enum(["add", "remove", "transfer"]),
  expectedVersion: z.number().int().min(0),
});

// ── audit log query ───────────────────────────────────────────────────────────
export const rbacAuditQuerySchema = z.object({
  requestId: z.coerce.number().int().positive().optional(),
  actionKeys: z
    .preprocess(
      (value) => (typeof value === "string" ? value.split(",") : value),
      z
        .array(
          z
            .string()
            .max(100)
            .regex(/^[a-z_]+$/),
        )
        .max(50),
    )
    .optional(),
  memberId: z.string().min(1).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(50),
  actorId: z.string().optional(),
  targetType: z.string().optional(),
  targetId: z.string().optional(),
  search: z.string().max(200).optional(),
  result: z.enum(["success", "conflict", "failed"]).optional(),
  since: z.string().datetime().optional(),
});

// ── HR sync inputs ────────────────────────────────────────────────────────────
export const hrJoinSchema = z.object({ userId: z.string().min(1) });
export const hrMoveSchema = z.object({ userId: z.string().min(1), newOrgId: z.string().min(1) });
export const hrDisableSchema = z.object({ userId: z.string().min(1) });

// ── change request / draft ────────────────────────────────────────────────────
const rolePermissionChange = z.object({ roleId: keyToken, permissionId: permissionKey });
const manualGrantChange = z.object({ userId: z.string().min(1), roleId: keyToken });
const draftRule = newRuleSchema.extend({ enabled: z.boolean(), includeChildren: z.boolean() });
export const rbacChangeSetSchema = z
  .object({
    baseVersion: z.number().int().min(0),
    reason: z.string().max(500),
    createdRoles: z
      .array(
        z.object({
          id: keyToken,
          name: z.string().trim().min(1).max(120),
          description: z.string().max(1000),
          purpose: z.string().max(240).optional(),
          translations: rbacRoleTranslationsSchema.optional(),
        }),
      )
      .max(100)
      .optional(),
    createdPermissions: z.array(z.never()).max(0).optional(),
    rolePermissions: z
      .object({ grant: z.array(rolePermissionChange).max(1000), revoke: z.array(rolePermissionChange).max(1000) })
      .optional(),
    rules: z
      .object({
        create: z.array(draftRule).max(100),
        update: z.array(draftRule.extend({ id: keyToken, excludedUserIds: z.array(z.string()) })).max(100),
        disable: z.array(keyToken).max(100),
      })
      .optional(),
    manualGrants: z
      .object({
        assign: z.array(manualGrantChange.extend({ expiresAt: z.string().datetime().nullable().optional() })).max(100),
        unassign: z.array(manualGrantChange).max(100),
      })
      .optional(),
  })
  .strict();
export const rbacDraftScopeSchema = z.object({ roleId: keyToken.optional() });
export const rbacDraftSaveSchema = z.object({
  roleId: keyToken.optional(),
  draft: rbacChangeSetSchema,
  baseVersion: z.number().int().min(0),
});
export const rbacSubmitDraftSchema = z
  .object({
    reason: z.string().trim().min(1).max(500),
    roleId: keyToken.optional(),
    expectedDraftUpdatedAt: z.string().datetime().optional(),
  })
  .strict();
export const rbacGrantReviewSchema = z.object({ expectedVersion: z.number().int().min(0) }).strict();
export const rbacChangeRequestQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(50).default(20),
  status: z.string().optional(),
  search: z.string().max(200).optional(),
  authorId: z.string().optional(),
  excludeAuthorId: z.string().optional(),
});
export const rbacRejectSchema = z.object({
  reason: z.string().trim().min(1).max(500),
});
export const rbacApproveSchema = z
  .object({ expectedVersion: z.number().int().min(0), reason: z.string().trim().max(500).optional() })
  .strict();
export type RbacApprove = z.infer<typeof rbacApproveSchema>;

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
export type RbacRulePreviewInput = z.infer<typeof rbacRulePreviewSchema>;
export type RbacMembershipInput = z.infer<typeof rbacMembershipSchema>;
