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

// ── Inferred input types (shared by server validation and client code) ──────

export type NewPermissionGroup = z.infer<typeof newPermissionGroupSchema>;
export type PermissionGroupUpdate = z.infer<typeof permissionGroupUpdateSchema>;
export type NewPermission = z.infer<typeof newPermissionSchema>;
export type PermissionUpdate = z.infer<typeof permissionUpdateSchema>;
export type NewRole = z.infer<typeof newRoleSchema>;
export type RoleUpdate = z.infer<typeof roleUpdateSchema>;
