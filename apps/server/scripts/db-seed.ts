/**
 * Database seed script for Aibuddy
 *
 * Creates initial data for development:
 * 1. Models (AI model registry)
 * 2. Tier configs (lite/pro/ultra)
 * 3. Roles (admin/user/guest)
 * 4. Admin user + test users
 * 5. Invitation codes
 * 6. Agents (built-in)
 * 7. MCP servers (system)
 *
 * Usage: pnpm db:seed
 */

import "dotenv/config";

import { hashPassword } from "better-auth/crypto";
import { and, eq } from "drizzle-orm";

import { MODEL_CATALOG, TOOL_CONFIG_METAS } from "@aibuddy/common";

import { db } from "../src/db";
import {
  account,
  agent,
  company,
  companyDossier,
  invitationCode,
  mcpServer,
  model,
  opportunity,
  rbacPermission,
  rbacPermissionGroup,
  rbacRolePermission,
  role,
  signal,
  tierConfig,
  user,
  userRole,
} from "../src/db/schemas";
import {
  WORKBENCH_COMPANIES,
  WORKBENCH_COMPANY_IDS,
  WORKBENCH_DOSSIERS,
  WORKBENCH_OPPORTUNITIES,
  WORKBENCH_SIGNALS,
} from "./workbench-seed-data";

// ============================================================================
// Helpers
// ============================================================================

async function upsert<T>(label: string, checkFn: () => Promise<T | undefined>, insertFn: () => Promise<void>) {
  const existing = await checkFn();
  if (existing) {
    console.log(`  skip: ${label} already exists`);
    return;
  }
  await insertFn();
  console.log(`  + ${label}`);
}

// ============================================================================
// 1. Models
// ============================================================================

async function seedModels() {
  console.log("\n--- Models ---");
  for (const m of MODEL_CATALOG) {
    await upsert(
      m.name,
      () => db.query.model.findFirst({ where: eq(model.slug, m.slug) }),
      async () => {
        await db.insert(model).values(m);
      },
    );
  }
}

// ============================================================================
// 2. Tier Configs
// ============================================================================

async function seedTierConfigs() {
  console.log("\n--- Tier Configs ---");

  async function modelId(slug: string): Promise<string> {
    const [m] = await db.select({ id: model.id }).from(model).where(eq(model.slug, slug)).limit(1);
    if (!m) throw new Error(`Model "${slug}" not found`);
    return m.id;
  }

  // Capability is UNIVERSAL across tiers — every tier gets the FULL toolset + the
  // same generous step budget. Tiers differ ONLY in QUOTA (monthlyCredits +
  // overage) and the default model. Rationale: crippling a basic user's CAPABILITY
  // (fewer tools, a 30-step cliff) reads as "this product is weak" and kills
  // conversion; metering USAGE lets everyone feel the full value and upgrade for
  // more of what they already rely on. Tools derive from the shared registry so a
  // new tool reaches every tier with zero drift.
  const CAPABILITY_TOOLS = TOOL_CONFIG_METAS.map((m) => m.key);
  const MAX_STEPS = 200;

  const tiers = [
    {
      tier: "lite",
      displayName: "Lite",
      description: "Basic tasks with economy models",
      defaultModelSlug: "gpt-5.4-mini",
      compactionModelSlug: "claude-haiku-4.5",
      allowedTools: CAPABILITY_TOOLS,
      maxSteps: MAX_STEPS,
      monthlyCredits: 500,
      creditRate: 1000,
      overageStrategy: "block",
      overageLimit: 0,
      isDefault: false,
      sortOrder: 0,
    },
    {
      tier: "pro",
      displayName: "Pro",
      description: "Complex programming and multi-step tasks",
      defaultModelSlug: "claude-sonnet-4.6",
      compactionModelSlug: "claude-haiku-4.5",
      allowedTools: CAPABILITY_TOOLS,
      maxSteps: MAX_STEPS,
      monthlyCredits: 2000,
      creditRate: 1000,
      overageStrategy: "overage_limit",
      overageLimit: 500,
      isDefault: true,
      sortOrder: 1,
    },
    {
      tier: "ultra",
      displayName: "Ultra",
      description: "Advanced reasoning with top-tier models and sub-agent orchestration",
      defaultModelSlug: "claude-opus-4.6",
      compactionModelSlug: "grok-4.1-fast-non-reasoning",
      allowedTools: CAPABILITY_TOOLS,
      maxSteps: MAX_STEPS,
      monthlyCredits: 10000,
      creditRate: 1000,
      overageStrategy: "allow",
      overageLimit: 0,
      isDefault: false,
      sortOrder: 2,
    },
  ];

  for (const t of tiers) {
    await upsert(
      t.tier,
      () => db.query.tierConfig.findFirst({ where: eq(tierConfig.tier, t.tier) }),
      async () => {
        const { defaultModelSlug, compactionModelSlug, ...rest } = t;
        const defaultModelId = await modelId(defaultModelSlug);
        const compactionModelId = await modelId(compactionModelSlug);
        await db.insert(tierConfig).values({ ...rest, defaultModelId, compactionModelId });
      },
    );
  }
}

// ============================================================================
// 3. Roles
// ============================================================================

async function seedRoles() {
  console.log("\n--- Roles ---");

  const roles = [
    { name: "admin", displayName: "Admin", description: "Full system access", level: 100, isBuiltin: true },
    { name: "user", displayName: "User", description: "Standard user", level: 10, isBuiltin: true },
    { name: "guest", displayName: "Guest", description: "Read-only access", level: 1, isBuiltin: true },
  ];

  for (const r of roles) {
    await upsert(
      r.name,
      () => db.query.role.findFirst({ where: eq(role.name, r.name) }),
      async () => {
        await db.insert(role).values(r);
      },
    );
  }
}

// ============================================================================
// 4. Users (admin + test)
// ============================================================================

async function seedUsers() {
  console.log("\n--- Users ---");

  const users = [
    { email: "admin@aibuddy.day", username: "admin", name: "Admin", password: "admin@123", roleName: "admin" },
    { email: "user1@aibuddy.day", username: "user1", name: "Test User 1", password: "aibuddy@123", roleName: "user" },
    { email: "user2@aibuddy.day", username: "user2", name: "Test User 2", password: "aibuddy@123", roleName: "user" },
    { email: "guest@aibuddy.day", username: "guest", name: "Guest User", password: "aibuddy@123", roleName: "guest" },
  ];

  for (const u of users) {
    await upsert(
      u.username,
      () => db.query.user.findFirst({ where: eq(user.email, u.email) }),
      async () => {
        const hash = await hashPassword(u.password);
        const userId = crypto.randomUUID();

        // Insert user (better-auth core table)
        await db.insert(user).values({
          id: userId,
          email: u.email,
          name: u.name,
          username: u.username,
          emailVerified: true,
          isInvited: true,
        });

        // Insert credential account (better-auth stores password here)
        await db.insert(account).values({
          id: crypto.randomUUID(),
          userId,
          accountId: userId,
          providerId: "credential",
          password: hash,
        });

        // Assign role
        const r = await db.query.role.findFirst({ where: eq(role.name, u.roleName) });
        if (r) {
          await db.insert(userRole).values({ userId, roleId: r.id });
        }
      },
    );
  }

  console.log("\n  Accounts:");
  console.log("    admin@aibuddy.day / admin@123");
  console.log("    user1@aibuddy.day / aibuddy@123");
  console.log("    user2@aibuddy.day / aibuddy@123");
  console.log("    guest@aibuddy.day / aibuddy@123");
}

// ============================================================================
// 5. Invitation Codes
// ============================================================================

async function seedInvitationCodes() {
  console.log("\n--- Invitation Codes ---");

  const codes: string[] = [];
  for (let i = 0; i < 10; i++) {
    codes.push(Math.floor(100000 + Math.random() * 900000).toString());
  }

  for (const code of codes) {
    await upsert(
      code,
      () => db.query.invitationCode.findFirst({ where: eq(invitationCode.code, code) }),
      async () => {
        await db
          .insert(invitationCode)
          .values({ code, type: "general", maxUses: 10, isActive: true, note: "Seed data" });
      },
    );
  }
}

// ============================================================================
// 6. Agents
// ============================================================================

async function seedAgents() {
  console.log("\n--- Agents ---");

  // The built-in channel lead ("aibuddy") and idle-follow-up ("nudge") are
  // code-defined system agents (SYSTEM_LEAD_AGENT / SYSTEM_NUDGE_AGENT in
  // @aibuddy/common), injected at routing/display time — NOT seeded here.
  const agents = [
    {
      slug: "general",
      name: "General Assistant",
      description: "General-purpose AI assistant",
      category: "general",
      isBuiltin: true,
      tools: "*" as const,
    },
    {
      slug: "writing",
      name: "Writing Assistant",
      description: "Focused on writing, editing, and translation",
      category: "writing",
      isBuiltin: true,
      tools: ["view_skill", "tavily_search"] as string[],
    },
  ];

  for (const a of agents) {
    await upsert(
      a.slug,
      () => db.query.agent.findFirst({ where: eq(agent.slug, a.slug) }),
      async () => {
        await db.insert(agent).values(a);
      },
    );
  }
}

// ============================================================================
// 7. MCP Servers (system)
// ============================================================================

async function seedMcpServers() {
  console.log("\n--- MCP Servers ---");

  const servers = [
    {
      name: "linear",
      displayName: "Linear",
      author: "Linear",
      description: "Integrate Linear issue tracking and project management",
      icon: "simple-icons:linear",
      transport: { type: "http" as const, url: "https://mcp.linear.app/mcp" },
      minTier: "pro",
      authType: "oauth" as const,
      sortOrder: 1,
    },
  ];

  for (const s of servers) {
    await upsert(
      s.name,
      () => db.query.mcpServer.findFirst({ where: eq(mcpServer.name, s.name) }),
      async () => {
        await db.insert(mcpServer).values({ ...s, scope: "system" });
      },
    );
  }
}

// ============================================================================
// Main
// ============================================================================

// ============================================================================
// 8. RBAC — permission catalog + admin grants
// ============================================================================

async function seedRbac() {
  console.log("\n--- RBAC (permissions) ---");

  const catalog: Array<{
    id: string;
    name: string;
    route: string;
    category: string;
    warn?: string;
    perms: Array<{ action: string; name: string; description: string }>;
  }> = [
    {
      id: "users",
      name: "用户管理",
      route: "/admin/users",
      category: "access",
      perms: [
        { action: "read", name: "查看用户", description: "查看用户与会话列表" },
        { action: "write", name: "编辑用户", description: "改角色 / 踢会话 / 发额度" },
      ],
    },
    {
      id: "rbac",
      name: "角色与权限",
      route: "/admin/access",
      category: "access",
      warn: "等同超管",
      perms: [
        { action: "read", name: "查看", description: "查看角色与权限" },
        { action: "manage", name: "管理", description: "增删改角色、分配权限" },
      ],
    },
    { id: "models", name: "模型", route: "/admin/models", category: "ai", perms: [{ action: "manage", name: "管理", description: "模型增删改" }] },
    { id: "agents", name: "系统智能体", route: "/admin/agents", category: "ai", perms: [{ action: "manage", name: "管理", description: "系统 agent 增删改" }] },
    { id: "mcp", name: "MCP 服务器", route: "/admin/mcp", category: "ai", perms: [{ action: "manage", name: "管理", description: "MCP 服务器增删改" }] },
    { id: "skills", name: "系统技能", route: "/admin/skills", category: "ai", perms: [{ action: "manage", name: "管理", description: "技能上传 / 删除" }] },
    {
      id: "schedules",
      name: "调度",
      route: "/admin/schedules",
      category: "ops",
      perms: [
        { action: "read", name: "查看", description: "查看调度" },
        { action: "manage", name: "强制停用", description: "强制停用调度" },
      ],
    },
    {
      id: "tasks",
      name: "任务",
      route: "/admin/tasks",
      category: "ops",
      perms: [
        { action: "read", name: "查看", description: "查看任务与步骤" },
        { action: "manage", name: "中止", description: "强制中止任务" },
      ],
    },
    { id: "monitoring", name: "监控", route: "/admin/monitoring", category: "ops", perms: [{ action: "read", name: "查看", description: "查看监控与队列" }] },
    { id: "knowledge", name: "知识库审核", route: "/admin/knowledge", category: "content", perms: [{ action: "review", name: "审核", description: "审核系统知识文档" }] },
    { id: "billing", name: "计费", route: "/admin/billing", category: "content", perms: [{ action: "manage", name: "管理", description: "订阅 / 额度 / tier / 邀请码" }] },
  ];

  const allKeys: string[] = [];
  for (let gi = 0; gi < catalog.length; gi++) {
    const g = catalog[gi];
    await upsert(
      `group ${g.id}`,
      () => db.query.rbacPermissionGroup.findFirst({ where: eq(rbacPermissionGroup.id, g.id) }),
      async () => {
        await db.insert(rbacPermissionGroup).values({
          id: g.id,
          name: g.name,
          route: g.route,
          category: g.category,
          warn: g.warn ?? null,
          sort: gi,
        });
      },
    );
    for (let pi = 0; pi < g.perms.length; pi++) {
      const p = g.perms[pi];
      const key = `${g.id}:${p.action}`;
      allKeys.push(key);
      await upsert(
        `perm ${key}`,
        () => db.query.rbacPermission.findFirst({ where: eq(rbacPermission.key, key) }),
        async () => {
          await db.insert(rbacPermission).values({ groupId: g.id, key, name: p.name, description: p.description, sort: pi });
        },
      );
    }
  }

  // admin role holds every permission.
  const admin = await db.query.role.findFirst({ where: eq(role.name, "admin") });
  if (admin) {
    for (const key of allKeys) {
      await upsert(
        `grant admin ${key}`,
        () =>
          db.query.rbacRolePermission.findFirst({
            where: and(eq(rbacRolePermission.roleId, admin.id), eq(rbacRolePermission.permissionKey, key)),
          }),
        async () => {
          await db.insert(rbacRolePermission).values({ roleId: admin.id, permissionKey: key });
        },
      );
    }
  }
}

// ============================================================================
// 8. Workbench — companies / signals / opportunities (recruiting BD radar)
// ============================================================================

async function seedWorkbench() {
  console.log("\n--- Workbench ---");
  await upsert(
    "workbench companies + signals + opportunities",
    () => db.query.company.findFirst({ where: eq(company.id, WORKBENCH_COMPANY_IDS[0]) }),
    async () => {
      await db.insert(company).values([...WORKBENCH_COMPANIES]);
      await db.insert(companyDossier).values([...WORKBENCH_DOSSIERS]);
      await db.insert(signal).values([...WORKBENCH_SIGNALS]);
      await db.insert(opportunity).values([...WORKBENCH_OPPORTUNITIES]);
    },
  );
}

async function main() {
  console.log("Seeding Aibuddy database...");

  if (process.env.NODE_ENV === "production") {
    console.error("Cannot seed in production!");
    process.exit(1);
  }

  try {
    await seedModels();
    await seedTierConfigs();
    await seedRoles();
    await seedUsers();
    await seedRbac();
    await seedInvitationCodes();
    await seedAgents();
    await seedMcpServers();
    await seedWorkbench();

    console.log("\nSeed complete.");
    process.exit(0);
  } catch (error) {
    console.error("\nSeed failed:", error);
    process.exit(1);
  }
}

main().then(() => {
  console.log("");
});
