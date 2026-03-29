/**
 * Database seed script for Zapvol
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
import { eq, or } from "drizzle-orm";

import { db } from "../src/db";
import { account, agent, invitationCode, mcpServer, model, role, tierConfig, user, userRole } from "../src/db/schema";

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
      name: "MiniMax M2.5",
      provider: "minimax",
      gatewayModelId: "minimax/minimax-m2.5",
      providers: ["minimax"],
      contextWindow: 196608,
      maxOutput: 196608,
      inputPrice: 0.2,
      outputPrice: 1.2,
      threshold: 0.9,
      minTier: "lite",
      capabilities: cap({ tools: true }),
      enabled: true,
      sortOrder: 0,
    },
    {
      slug: "minimax-m2.7",
      name: "MiniMax M2.7",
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
      name: "GPT-5.4",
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
      name: "GPT-5.4 Mini",
      provider: "openai",
      gatewayModelId: "openai/gpt-5-mini",
      providers: ["openai", "azure"],
      contextWindow: 400000,
      maxOutput: 128000,
      inputPrice: 0.75,
      outputPrice: 4.5,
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
      slug: "claude-opus-4.5",
      name: "Claude Opus 4.5",
      provider: "anthropic",
      gatewayModelId: "anthropic/claude-opus-4.5",
      providers: ["anthropic", "azure", "google", "amazon-bedrock"],
      contextWindow: 200000,
      maxOutput: 64000,
      inputPrice: 5,
      outputPrice: 25,
      threshold: 0.8,
      minTier: "ultra",
      capabilities: cap({ tools: true, vision: true }),
      enabled: true,
      sortOrder: 20,
    },
    {
      slug: "claude-sonnet-4.5",
      name: "Claude Sonnet 4.5",
      provider: "anthropic",
      gatewayModelId: "anthropic/claude-sonnet-4.5",
      providers: ["anthropic", "azure", "google", "amazon-bedrock"],
      contextWindow: 1000000,
      maxOutput: 64000,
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
      name: "Claude Haiku 4.5",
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
        "complete",
        "confirm",
        "tavily_search",
        "filesystem",
        "execute",
      ],
      maxSteps: 15,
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
      defaultModelSlug: "claude-sonnet-4.5",
      compactionModelSlug: "claude-haiku-4.5",
      allowedTools: [
        "ask_user_question",
        "write_todos",
        "complete",
        "confirm",
        "tavily_search",
        "filesystem",
        "execute",
        "run_code",
        "read_skill",
      ],
      maxSteps: 30,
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
      defaultModelSlug: "claude-opus-4.5",
      compactionModelSlug: "claude-haiku-4.5",
      allowedTools: [
        "ask_user_question",
        "write_todos",
        "complete",
        "confirm",
        "tavily_search",
        "filesystem",
        "execute",
        "run_code",
        "task",
        "read_skill",
      ],
      maxSteps: 60,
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
    { name: "admin", displayName: "Admin", description: "Full system access", level: 100 },
    { name: "user", displayName: "User", description: "Standard user", level: 10 },
    { name: "guest", displayName: "Guest", description: "Read-only access", level: 1 },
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
    { email: "admin@zapvol.com", username: "admin", name: "Admin", password: "admin@123", roleName: "admin" },
    { email: "user1@zapvol.com", username: "user1", name: "Test User 1", password: "zapvol@123", roleName: "user" },
    { email: "user2@zapvol.com", username: "user2", name: "Test User 2", password: "zapvol@123", roleName: "user" },
    { email: "guest@zapvol.com", username: "guest", name: "Guest User", password: "zapvol@123", roleName: "guest" },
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
  console.log("    admin@zapvol.com / admin@123");
  console.log("    user1@zapvol.com / zapvol@123");
  console.log("    user2@zapvol.com / zapvol@123");
  console.log("    guest@zapvol.com / zapvol@123");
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

  const agents = [
    {
      slug: "general",
      name: "General Assistant",
      description: "General-purpose AI assistant",
      isBuiltin: true,
      tools: "*" as const,
    },
    {
      slug: "coding",
      name: "Code Assistant",
      description: "Focused on code generation, editing, and refactoring",
      isBuiltin: true,
      tools: "*" as const,
    },
    {
      slug: "writing",
      name: "Writing Assistant",
      description: "Focused on writing, editing, and translation",
      isBuiltin: true,
      tools: ["read_skill", "tavily_search"] as string[],
    },
    {
      slug: "data",
      name: "Data Analyst",
      description: "Focused on data analysis and visualization",
      isBuiltin: true,
      tools: ["run_code", "read_skill"] as string[],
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
    {
      name: "chrome-devtools",
      displayName: "Chrome DevTools",
      author: "Google",
      description: "Browser automation and debugging via Chrome DevTools",
      icon: "simple-icons:googlechrome",
      transport: { type: "stdio" as const, command: "npx", args: ["chrome-devtools-mcp@latest", "--autoConnect"] },
      minTier: "pro",
      authType: "none" as const,
      sortOrder: 0,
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

async function main() {
  console.log("Seeding Zapvol database...");

  if (process.env.NODE_ENV === "production") {
    console.error("Cannot seed in production!");
    process.exit(1);
  }

  try {
    await seedModels();
    await seedTierConfigs();
    await seedRoles();
    await seedUsers();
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

main();
