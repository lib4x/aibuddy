/**
 * Production-safe base catalog — the system data every deployment needs to boot:
 * models, tier configs, roles, RBAC permissions + admin grants, built-in agents,
 * and system MCP servers.
 *
 * Every write goes through `upsert`, so `bootstrapCore()` is idempotent and safe
 * to re-run. It creates NO accounts, invite codes, or demo data — those live in
 * the dev-only db-seed.ts. Shared by both db:seed (dev, runs this + demo) and
 * db:bootstrap:prod (prod, runs ONLY this).
 */

import { and, eq } from "drizzle-orm";

import { MODEL_CATALOG, TOOL_CONFIG_METAS } from "@aibuddy/common";

import { db } from "../../src/db";
import {
  agent,
  mcpServer,
  model,
  rbacPermission,
  rbacPermissionGroup,
  rbacRolePermission,
  role,
  tierConfig,
} from "../../src/db/schemas";

// ============================================================================
// Helper
// ============================================================================

export async function upsert<T>(label: string, checkFn: () => Promise<T | undefined>, insertFn: () => Promise<void>) {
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

  // Tiers differ ONLY in quota (allotment + refill cadence). At launch every tier hard-stops
  // when its pool is exhausted ("block") — no overage until payment infra exists. `free` is the
  // default for new signups: a small DAILY allotment (resets every day → drives return visits);
  // paid tiers refill MONTHLY.
  const tiers = [
    {
      tier: "free",
      displayName: "Free",
      description: "Daily allowance to try the full product",
      defaultModelSlug: "gpt-5.6-luna",
      compactionModelSlug: "gemini-3.5-flash-lite",
      allowedTools: CAPABILITY_TOOLS,
      maxSteps: MAX_STEPS,
      monthlyCredits: 80,
      refillPeriod: "daily",
      creditRate: 1000,
      overageStrategy: "block",
      overageLimit: 0,
      isDefault: true,
      sortOrder: 0,
    },
    {
      tier: "lite",
      displayName: "Lite",
      description: "Basic tasks with economy models",
      defaultModelSlug: "gpt-5.6-luna",
      compactionModelSlug: "gemini-3.5-flash-lite",
      allowedTools: CAPABILITY_TOOLS,
      maxSteps: MAX_STEPS,
      monthlyCredits: 800,
      refillPeriod: "monthly",
      creditRate: 1000,
      overageStrategy: "block",
      overageLimit: 0,
      isDefault: false,
      sortOrder: 1,
    },
    {
      tier: "pro",
      displayName: "Pro",
      description: "Complex programming and multi-step tasks",
      defaultModelSlug: "claude-sonnet-5",
      compactionModelSlug: "gemini-3.5-flash-lite",
      allowedTools: CAPABILITY_TOOLS,
      maxSteps: MAX_STEPS,
      monthlyCredits: 3000,
      refillPeriod: "monthly",
      creditRate: 1000,
      overageStrategy: "block",
      overageLimit: 0,
      isDefault: false,
      sortOrder: 2,
    },
    {
      tier: "ultra",
      displayName: "Ultra",
      description: "Advanced reasoning with top-tier models and sub-agent orchestration",
      defaultModelSlug: "claude-sonnet-5",
      compactionModelSlug: "gemini-3.5-flash-lite",
      allowedTools: CAPABILITY_TOOLS,
      maxSteps: MAX_STEPS,
      monthlyCredits: 10000,
      refillPeriod: "monthly",
      creditRate: 1000,
      overageStrategy: "block",
      overageLimit: 0,
      isDefault: false,
      sortOrder: 3,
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
// 4. Agents (built-in)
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
// 5. MCP Servers (system)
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
// 6. RBAC — permission catalog + admin grants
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
    {
      id: "models",
      name: "模型",
      route: "/admin/models",
      category: "ai",
      perms: [{ action: "manage", name: "管理", description: "模型增删改" }],
    },
    {
      id: "agents",
      name: "系统智能体",
      route: "/admin/agents",
      category: "ai",
      perms: [{ action: "manage", name: "管理", description: "系统 agent 增删改" }],
    },
    {
      id: "mcp",
      name: "MCP 服务器",
      route: "/admin/mcp",
      category: "ai",
      perms: [{ action: "manage", name: "管理", description: "MCP 服务器增删改" }],
    },
    {
      id: "skills",
      name: "系统技能",
      route: "/admin/skills",
      category: "ai",
      perms: [{ action: "manage", name: "管理", description: "技能上传 / 删除" }],
    },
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
    {
      id: "monitoring",
      name: "监控",
      route: "/admin/monitoring",
      category: "ops",
      perms: [{ action: "read", name: "查看", description: "查看监控与队列" }],
    },
    {
      id: "knowledge",
      name: "知识库审核",
      route: "/admin/knowledge",
      category: "content",
      perms: [{ action: "review", name: "审核", description: "审核系统知识文档" }],
    },
    {
      id: "billing",
      name: "计费",
      route: "/admin/billing",
      category: "content",
      perms: [{ action: "manage", name: "管理", description: "订阅 / 额度 / tier / 邀请码" }],
    },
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
          await db
            .insert(rbacPermission)
            .values({ groupId: g.id, key, name: p.name, description: p.description, sort: pi });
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
// Public entry
// ============================================================================

/**
 * Seed the production-safe base catalog. Idempotent. Order matters: tier configs
 * reference models by slug; RBAC grants reference the admin role.
 */
export async function bootstrapCore() {
  await seedModels();
  await seedTierConfigs();
  await seedRoles();
  await seedRbac();
  await seedAgents();
  await seedMcpServers();
}
