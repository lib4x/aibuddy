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

import { db } from "../src/db";
import {
  account,
  agent,
  invitationCode,
  mcpServer,
  model,
  rbacPermission,
  rbacPermissionGroup,
  rbacRolePermission,
  role,
  tierConfig,
  user,
  userRole,
} from "../src/db/schemas";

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

  const cap = (c: Record<string, boolean>) => c;

  const models = [
    {
      slug: "minimax-m2.5",
      name: "MiniMax: MiniMax M2.5",
      description:
        "MiniMax-M2.5 is a SOTA large language model designed for real-world productivity. Trained in a diverse range of complex real-world digital working environments, M2.5 builds upon the coding expertise of M2.1 to extend into general office work, reaching fluency in generating and operating Word, Excel, and Powerpoint files, context switching between diverse software environments, and working across different agent and human teams. Scoring 80.2% on SWE-Bench Verified, 51.3% on Multi-SWE-Bench, and 76.3% on BrowseComp, M2.5 is also more token efficient than previous generations, having been trained to optimize its actions and output through planning.",
      provider: "minimax",
      gatewayModelId: "minimax/minimax-m2.5",
      providers: ["minimax"],
      contextWindow: 196608,
      maxOutput: 65536,
      inputPrice: 0.19,
      outputPrice: 1.15,
      threshold: 0.9,
      minTier: "lite",
      capabilities: cap({ tools: true }),
      enabled: true,
      sortOrder: 0,
    },
    {
      slug: "minimax-m2.7",
      name: "MiniMax: MiniMax M2.7",
      description:
        "MiniMax-M2.7 is a next-generation large language model designed for autonomous, real-world productivity and continuous improvement. Built to actively participate in its own evolution, M2.7 integrates advanced agentic capabilities through multi-agent collaboration, enabling it to plan, execute, and refine complex tasks across dynamic environments.\n\nTrained for production-grade performance, M2.7 handles workflows such as live debugging, root cause analysis, financial modeling, and full document generation across Word, Excel, and PowerPoint. It delivers strong results on benchmarks including 56.2% on SWE-Pro and 57.0% on Terminal Bench 2, while achieving a 1495 ELO on GDPval-AA, setting a new standard for multi-agent systems operating in real-world digital workflows.",
      provider: "minimax",
      gatewayModelId: "minimax/minimax-m2.7",
      providers: ["minimax"],
      contextWindow: 204800,
      maxOutput: 131072,
      inputPrice: 0.3,
      outputPrice: 1.2,
      threshold: 0.8,
      minTier: "pro",
      capabilities: cap({ tools: true }),
      enabled: true,
      sortOrder: 1,
    },
    {
      slug: "gpt-5.4",
      name: "OpenAI: GPT-5.4",
      description:
        "GPT-5.4 is OpenAI’s latest frontier model, unifying the Codex and GPT lines into a single system. It features a 1M+ token context window (922K input, 128K output) with support for text and image inputs, enabling high-context reasoning, coding, and multimodal analysis within the same workflow.\n\nThe model delivers improved performance in coding, document understanding, tool use, and instruction following. It is designed as a strong default for both general-purpose tasks and software engineering, capable of generating production-quality code, synthesizing information across multiple sources, and executing complex multi-step workflows with fewer iterations and greater token efficiency.",
      provider: "openai",
      gatewayModelId: "openai/gpt-5.4",
      providers: ["openai"],
      contextWindow: 1050000,
      maxOutput: 128000,
      inputPrice: 2.5,
      outputPrice: 15,
      threshold: 0.8,
      minTier: "pro",
      capabilities: cap({ tools: true }),
      enabled: true,
      sortOrder: 10,
    },
    {
      slug: "gpt-5.4-mini",
      name: "OpenAI: GPT-5 Mini",
      description:
        "GPT-5 Mini is a compact version of GPT-5, designed to handle lighter-weight reasoning tasks. It provides the same instruction-following and safety-tuning benefits as GPT-5, but with reduced latency and cost. GPT-5 Mini is the successor to OpenAI's o4-mini model.",
      provider: "openai",
      gatewayModelId: "openai/gpt-5-mini",
      providers: ["openai", "azure"],
      contextWindow: 400000,
      maxOutput: 128000,
      inputPrice: 0.25,
      outputPrice: 2,
      threshold: 0.8,
      minTier: "lite",
      capabilities: cap({ tools: true, vision: true }),
      enabled: true,
      sortOrder: 11,
    },
    {
      slug: "gpt-5.4-pro",
      name: "GPT-5.4 Pro",
      provider: "openai",
      gatewayModelId: "openai/gpt-5.4-pro",
      providers: ["openai"],
      contextWindow: 1050000,
      maxOutput: 128000,
      inputPrice: 30,
      outputPrice: 180,
      threshold: 0.8,
      minTier: "ultra",
      capabilities: cap({ tools: true }),
      enabled: true,
      sortOrder: 12,
    },
    {
      slug: "claude-opus-4.6",
      name: "Anthropic: Claude Opus 4.6",
      description:
        "Opus 4.6 is Anthropic’s strongest model for coding and long-running professional tasks. It is built for agents that operate across entire workflows rather than single prompts, making it especially effective...",
      provider: "anthropic",
      gatewayModelId: "anthropic/claude-opus-4.6",
      providers: ["anthropic", "azure", "google", "amazon-bedrock"],
      contextWindow: 1000000,
      maxOutput: 128000,
      inputPrice: 5,
      outputPrice: 25,
      threshold: 0.8,
      minTier: "ultra",
      capabilities: cap({ tools: true, vision: true }),
      enabled: true,
      sortOrder: 20,
    },
    {
      slug: "claude-sonnet-4.6",
      name: "Anthropic: Claude Sonnet 4.6",
      description:
        "Sonnet 4.6 is Anthropic's most capable Sonnet-class model yet, with frontier performance across coding, agents, and professional work. It excels at iterative development, complex codebase navigation, end-to-end project management with...",
      provider: "anthropic",
      gatewayModelId: "anthropic/claude-sonnet-4.6",
      providers: ["anthropic", "azure", "google", "amazon-bedrock"],
      contextWindow: 1000000,
      maxOutput: 128000,
      inputPrice: 3,
      outputPrice: 15,
      threshold: 0.8,
      minTier: "pro",
      capabilities: cap({ tools: true, vision: true }),
      enabled: true,
      sortOrder: 21,
    },
    {
      slug: "claude-haiku-4.5",
      name: "Anthropic: Claude Haiku 4.5",
      description:
        "Claude Haiku 4.5 is Anthropic’s fastest and most efficient model, delivering near-frontier intelligence at a fraction of the cost and latency of larger Claude models. Matching Claude Sonnet 4’s performance...",
      provider: "anthropic",
      gatewayModelId: "anthropic/claude-haiku-4.5",
      providers: ["anthropic", "azure", "google", "amazon-bedrock"],
      contextWindow: 200000,
      maxOutput: 64000,
      inputPrice: 1,
      outputPrice: 5,
      threshold: 0.8,
      minTier: "lite",
      capabilities: cap({ tools: true, vision: true }),
      enabled: true,
      sortOrder: 22,
    },
    {
      slug: "grok-4.1-fast-non-reasoning",
      name: "Grok 4.1 Fast Non Reasoning",
      provider: "xai",
      gatewayModelId: "xai/grok-4.1-fast-non-reasoning",
      providers: ["xai"],
      contextWindow: 2000000,
      maxOutput: 30000,
      inputPrice: 0.2,
      outputPrice: 0.5,
      threshold: 0.85,
      minTier: "lite",
      capabilities: cap({ tools: true }),
      enabled: true,
      sortOrder: 40,
    },
    {
      slug: "grok-4.1-fast-reasoning",
      name: "Grok 4.1 Fast",
      provider: "xai",
      gatewayModelId: "xai/grok-4.1-fast-reasoning",
      providers: ["xai"],
      contextWindow: 2000000,
      maxOutput: 30000,
      inputPrice: 0.2,
      outputPrice: 0.5,
      threshold: 0.85,
      minTier: "pro",
      capabilities: cap({ tools: true, reasoning: true }),
      // 推理型模型:默认跟随模型自身的思考行为。其余模型走列默认 'none';admin 可在 admin/models 逐个调档。
      reasoningEffort: "provider-default",
      enabled: true,
      sortOrder: 41,
    },
  ];

  for (const m of models) {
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

  const tiers = [
    {
      tier: "lite",
      displayName: "Lite",
      description: "Basic tasks with economy models",
      defaultModelSlug: "gpt-5.4-mini",
      compactionModelSlug: "claude-haiku-4.5",
      allowedTools: [
        "ask_user_question",
        "write_todos",
        "planning",
        "complete",
        "confirm",
        "gate",
        "tavily_search",
        "filesystem",
        "execute",
      ],
      maxSteps: 30,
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
      allowedTools: [
        "ask_user_question",
        "write_todos",
        "planning",
        "complete",
        "confirm",
        "gate",
        "tavily_search",
        "filesystem",
        "execute",
        "exa_people_search",
        "exa_company_search",
        "view_skill",
        "memory",
        "inherit_context",
        "browser",
        "kanban",
        "knowledge",
        "draft_schedule",
        "wait_and_resume",
      ],
      maxSteps: 100,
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
      allowedTools: [
        "ask_user_question",
        "write_todos",
        "planning",
        "complete",
        "confirm",
        "gate",
        "tavily_search",
        "filesystem",
        "execute",
        "exa_company_search",
        "exa_people_search",
        "view_skill",
        "memory",
        "inherit_context",
        "task",
        "tool_search",
        "team",
        "kanban",
        "knowledge",
        "draft_schedule",
        "wait_and_resume",
      ],
      maxSteps: 200,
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
