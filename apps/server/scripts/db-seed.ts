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
import { and, eq, isNull } from "drizzle-orm";

import { MODEL_CATALOG, TOOL_CONFIG_METAS } from "@aibuddy/common";

import { db } from "../src/db";
import {
  account,
  agent,
  candidate,
  candidateActivitySignal,
  candidateEducation,
  candidateExperience,
  candidateProject,
  candidateSkill,
  candidateTouch,
  company,
  companyBenefit,
  companyRegistration,
  companyValue,
  invitationCode,
  jobPosting,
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
import { IMPORT_COMPANIES, IMPORT_JOBS, IMPORT_PROBE_USCC } from "./company-jobs-seed-data";
import { CAREER_CANDIDATE, POOL_CANDIDATE_IDS, POOL_CANDIDATES } from "./talent-seed-data";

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
      defaultModelSlug: "gpt-5.6-luna",
      compactionModelSlug: "gemini-3.5-flash-lite",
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
      defaultModelSlug: "claude-sonnet-5",
      compactionModelSlug: "gemini-3.5-flash-lite",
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
      defaultModelSlug: "claude-sonnet-5",
      compactionModelSlug: "gemini-3.5-flash-lite",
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
// 8. Workbench — companies / signals / opportunities (recruiting BD radar)
// ============================================================================

// NOTE: the old workbench mock (澜图 / 衡术 companies + signals + opportunities + dossiers) is no
// longer seeded — the real companies come from the tmp/jobs import (seedImportedJobs). The
// workbench-seed-data.ts fixture is kept dormant in the repo in case the BD demo needs reviving.

async function seedCareer() {
  console.log("\n--- Career (demo resume) ---");
  // The self-owned resume (Jonathan) attaches to the admin user (its id is generated per seed).
  const admin = await db.query.user.findFirst({ where: eq(user.email, "admin@aibuddy.day") });
  if (!admin) return;
  await upsert(
    "demo candidate (Jonathan)",
    () => db.query.candidate.findFirst({ where: eq(candidate.id, CAREER_CANDIDATE.id) }),
    async () => {
      // Candidate is normalized: main row here (incl. the read-whole showcase jsonb columns
      // links/positioning/practices/interests via ...main), the resume collections into child tables.
      const { experience, education, skills, projects, ...main } = CAREER_CANDIDATE;
      await db.insert(candidate).values({ ...main, ownerUserId: admin.id });
      await db
        .insert(candidateExperience)
        .values(experience.map((e, i) => ({ ...e, candidateId: CAREER_CANDIDATE.id, ordinal: i })));
      await db
        .insert(candidateEducation)
        .values(education.map((e, i) => ({ ...e, candidateId: CAREER_CANDIDATE.id, ordinal: i })));
      await db
        .insert(candidateSkill)
        .values(skills.map((s, i) => ({ ...s, candidateId: CAREER_CANDIDATE.id, ordinal: i })));
      await db
        .insert(candidateProject)
        .values(projects.map((p, i) => ({ ...p, candidateId: CAREER_CANDIDATE.id, ordinal: i })));
    },
  );

  // Pooled candidates (not self-owned) — populate the 人才库 list with resume-timeline cards.
  await upsert(
    "demo pool candidates",
    () => db.query.candidate.findFirst({ where: eq(candidate.id, POOL_CANDIDATE_IDS[0]) }),
    async () => {
      for (const c of POOL_CANDIDATES) {
        const { experience, education, skills, touches, activitySignals, ...main } = c;
        await db.insert(candidate).values(main);
        await db
          .insert(candidateExperience)
          .values(experience.map((e, i) => ({ ...e, candidateId: c.id, ordinal: i })));
        await db.insert(candidateEducation).values(education.map((e, i) => ({ ...e, candidateId: c.id, ordinal: i })));
        await db.insert(candidateSkill).values(skills.map((s, i) => ({ ...s, candidateId: c.id, ordinal: i })));
        await db.insert(candidateTouch).values(touches.map((tch, i) => ({ ...tch, candidateId: c.id, ordinal: i })));
        if (activitySignals?.length)
          await db
            .insert(candidateActivitySignal)
            .values(activitySignals.map((s, i) => ({ ...s, candidateId: c.id, ordinal: i })));
      }
    },
  );
}

async function seedImportedJobs() {
  console.log("\n--- Imported jobs + companies (tmp/jobs) ---");
  await upsert(
    "imported jobs + companies",
    () => db.query.company.findFirst({ where: eq(company.unifiedSocialCreditCode, IMPORT_PROBE_USCC) }),
    async () => {
      for (const c of IMPORT_COMPANIES) {
        const { registration, benefits, values, ...main } = c;
        await db.insert(company).values({ ...main, status: "confirmed" });
        await db.insert(companyRegistration).values({ companyId: c.id, ...registration });
        if (benefits.length)
          await db.insert(companyBenefit).values(benefits.map((name, i) => ({ companyId: c.id, ordinal: i, name })));
        if (values.length)
          await db.insert(companyValue).values(values.map((text, i) => ({ companyId: c.id, ordinal: i, text })));
      }
      await db.insert(jobPosting).values(IMPORT_JOBS.map((j) => ({ ...j })));

      // Derive one 招聘 signal + one 商机 per company from its real openings — fills the BD radar.
      for (const c of IMPORT_COMPANIES) {
        const coJobs = IMPORT_JOBS.filter((j) => j.companyId === c.id);
        if (!coJobs.length) continue;
        const roles = coJobs.map((j) => j.title);
        const maxPay = Math.max(...coJobs.map((j) => j.salary.max));
        const signalId = crypto.randomUUID();
        await db.insert(signal).values({
          id: signalId,
          companyId: c.id,
          type: "hire",
          impact: maxPay >= 60 ? "strong" : "medium",
          occurredAt: "2026-08",
          title: `在招 ${roles.length} 个 AI 岗位`,
          detail: `${c.name} 正在招聘：${roles.join("、")}。`,
          impliedRoles: roles,
          dedupeKey: `import:hire:${c.id}`,
          provenance: { source: "BOSS 直聘", confidence: "high", fetchedAt: "2026-08-25T00:00:00.000Z" },
        });
        await db.insert(opportunity).values({
          id: crypto.randomUUID(),
          companyId: c.id,
          signalId,
          signalType: "hire",
          // 商机标题不含公司名 —— 卡片已把公司名作为标题展示,避免重复。
          title: `AI 团队扩张`,
          summary: `在招 ${roles.join(" / ")}，可切入 AI 人才交付。`,
          source: "BOSS 直聘",
          signalStrength: Math.min(95, 70 + (roles.length - 1) * 10),
          freshness: 90,
          fit: 75,
          fitPending: false,
          relatedRoles: roles,
          estimatedFee: { min: Math.round(maxPay * 0.2), max: Math.round(maxPay * 0.3), currency: "CNY" },
          stage: "radar",
          ownerId: null,
        });
      }
    },
  );
}

// 简历反推插旗 —— link resume experience rows to tracked companies by name/alias
// containment. This is the edge 人才流动 (OrgTab inflow/outflow) is derived from.
// Idempotent: only fills rows whose companyId is still null. In production this is
// the candidate-enrichment step's job; here it's a one-shot so the demo has data.
async function linkResumeExperience() {
  console.log("\n--- 简历反推插旗 (link experience → tracked company) ---");
  const companies = await db.select({ id: company.id, name: company.name, aliases: company.aliases }).from(company);
  const rows = await db
    .select({ id: candidateExperience.id, company: candidateExperience.company })
    .from(candidateExperience)
    .where(isNull(candidateExperience.companyId));
  let linked = 0;
  for (const r of rows) {
    const ec = r.company.trim();
    if (!ec) continue;
    const hit = companies.find(
      (c) =>
        c.name.includes(ec) || (c.aliases as string[]).some((a) => Boolean(a) && (ec.includes(a) || a.includes(ec))),
    );
    if (!hit) continue;
    await db.update(candidateExperience).set({ companyId: hit.id }).where(eq(candidateExperience.id, r.id));
    linked++;
  }
  console.log(`  linked ${linked}/${rows.length} experience rows`);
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
    await seedCareer();
    await seedImportedJobs();
    await linkResumeExperience();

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
