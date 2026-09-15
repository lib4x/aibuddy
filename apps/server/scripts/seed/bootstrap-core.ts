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
  agentTeam,
  featuredScenario,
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

/**
 * A self-contained gradient avatar (data-URI SVG) with a single glyph — so the
 * seeded catalogue reads as a set of distinct, colourful experts out of the box
 * without shipping image assets. Rendered by AgentAvatar like any other avatar.
 */
function avatarUri(from: string, to: string, glyph: string): string {
  const svg =
    `<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 80 80'>` +
    `<defs><linearGradient id='g' x1='0' y1='0' x2='1' y2='1'>` +
    `<stop offset='0' stop-color='${from}'/><stop offset='1' stop-color='${to}'/></linearGradient></defs>` +
    `<rect width='80' height='80' fill='url(#g)'/>` +
    `<text x='40' y='51' font-size='34' font-weight='600' fill='white' text-anchor='middle' ` +
    `font-family='-apple-system,Segoe UI,sans-serif'>${glyph}</text></svg>`;
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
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
  // Built-in system agents referenced elsewhere in code (lead/responder etc.).
  const builtins = [
    {
      slug: "general",
      name: "General Assistant",
      description: "General-purpose AI assistant",
      category: "general",
      highlights: ["Q&A", "Research", "Drafting"] as string[],
      isBuiltin: true,
      tools: "*" as const,
    },
    {
      slug: "writing",
      name: "Writing Assistant",
      description: "Focused on writing, editing, and translation",
      category: "writing",
      highlights: ["Writing", "Editing", "Translation"] as string[],
      isBuiltin: true,
      tools: ["view_skill", "tavily_search"] as string[],
    },
  ];

  for (const a of builtins) {
    await upsert(
      a.slug,
      () => db.query.agent.findFirst({ where: eq(agent.slug, a.slug) }),
      async () => {
        await db.insert(agent).values(a);
      },
    );
  }

  // Showcase system experts — a starter catalogue so the discovery page reads as
  // a living marketplace out of the box. System (ownerId null), deletable (not
  // built-in). tools left null → inherit the tier default loadout.
  const showcase = [
    {
      slug: "content-creator",
      name: "内容创作专家",
      persona: "文爆爆",
      category: "writing",
      description: "擅长创作引人入胜的多平台内容，让品牌故事精准触达目标受众。",
      highlights: ["内容策略", "多平台创作", "品牌叙事"],
      avatar: avatarUri("#f97316", "#ef4444", "文"),
      starters: ["撰写一篇品牌故事型深度长文", "将现有内容改写适配 5 个社交平台", "为我制定一套可持续的内容策略"],
    },
    {
      slug: "job-coach",
      name: "求职顾问",
      persona: "求职猎手",
      category: "general",
      description: "自动搜索匹配职位、定制简历、生成结构化投递清单，帮你高效走完求职全流程。",
      highlights: ["职位搜索", "简历定制", "投递管理"],
      avatar: avatarUri("#3b82f6", "#6366f1", "职"),
      starters: ["帮我找匹配我背景的职位", "根据这个 JD 优化我的简历", "生成本周的投递计划"],
    },
    {
      slug: "data-analyst",
      name: "数据分析师",
      persona: "析数君",
      category: "data",
      description: "从杂乱数据里快速清洗、建模、出图，给你可落地的业务洞察。",
      highlights: ["数据清洗", "可视化", "洞察报告"],
      avatar: avatarUri("#f59e0b", "#f97316", "析"),
      starters: ["帮我分析这份销售数据的趋势", "把这组数据做成可视化图表", "总结这批用户行为的关键洞察"],
    },
    {
      slug: "product-manager",
      name: "产品经理",
      persona: "品方",
      category: "design",
      description: "把模糊想法收敛成清晰需求，产出规范 PRD 与竞品分析。",
      highlights: ["需求梳理", "PRD 撰写", "竞品分析"],
      avatar: avatarUri("#8b5cf6", "#d946ef", "品"),
      starters: ["帮我把这个想法拆成产品需求", "写一份这个功能的 PRD", "做一次竞品对比分析"],
    },
    {
      slug: "growth-marketer",
      name: "增长营销专家",
      persona: "增小盟",
      category: "ops",
      description: "从获客到转化全链路增长，数据驱动地优化每一分投放。",
      highlights: ["获客策略", "投放优化", "AB 测试"],
      avatar: avatarUri("#10b981", "#059669", "增"),
      starters: ["帮我设计一个获客活动方案", "优化我的广告投放结构", "设计一个 A/B 测试计划"],
    },
    {
      slug: "frontend-engineer",
      name: "前端工程师",
      persona: "码小前",
      category: "engineering",
      description: "组件化开发、性能优化、工程化落地，写出可维护的高质量前端。",
      highlights: ["组件开发", "性能优化", "工程化"],
      avatar: avatarUri("#06b6d4", "#3b82f6", "码"),
      starters: ["帮我实现这个交互组件", "排查并优化这个页面的性能", "给项目搭一套工程化规范"],
    },
    {
      slug: "ecommerce-operator",
      name: "电商运营专家",
      persona: "店掌柜",
      category: "ops",
      description: "店铺运营、活动策划、转化提升，一站式带你把店做起来。",
      highlights: ["店铺运营", "活动策划", "转化优化"],
      avatar: avatarUri("#ec4899", "#f43f5e", "店"),
      starters: ["帮我策划一场大促活动", "诊断我店铺的转化漏斗", "制定本月的运营计划"],
    },
    {
      slug: "video-editor",
      name: "短视频剪辑教练",
      persona: "剪神神",
      category: "writing",
      description: "精通短视频剪辑技巧与节奏把控，让每条视频都有专业冲击力。",
      highlights: ["短视频剪辑", "后期制作", "剪辑教学"],
      avatar: avatarUri("#6366f1", "#8b5cf6", "剪"),
      starters: ["帮我把这段素材剪成 30 秒成片", "设计一个卡点剪辑脚本", "教我做丝滑转场"],
    },
  ];

  for (const e of showcase) {
    await upsert(
      e.slug,
      () => db.query.agent.findFirst({ where: eq(agent.slug, e.slug) }),
      async () => {
        await db.insert(agent).values({
          slug: e.slug,
          name: e.name,
          persona: e.persona,
          description: e.description,
          category: e.category,
          highlights: e.highlights,
          avatar: e.avatar,
          config: { conversationStarters: e.starters },
        });
      },
    );
  }
}

// ============================================================================
// 4b. Agent Teams ("专家团", built-in) — reference built-in agents by slug
// ============================================================================

async function seedAgentTeams() {
  console.log("\n--- Agent Teams ---");

  const teams = [
    {
      slug: "content-studio",
      name: "内容创作专家团",
      description: "AI 驱动的多模态内容生产团队，覆盖策略、图文与短视频，端到端产出可发布内容。",
      category: "writing",
      highlights: ["内容策略", "多平台分发", "智能剪辑"] as string[],
      avatar: avatarUri("#f97316", "#ef4444", "内"),
      examplePrompts: ["帮我策划一周的内容选题", "把这篇长文改写适配 5 个平台", "把这段素材剪成短视频"] as string[],
      leadAgentSlug: "content-creator",
      members: [
        { agentSlug: "content-creator", roleLabel: "创意总监" },
        { agentSlug: "video-editor", roleLabel: "视频剪辑" },
        { agentSlug: "data-analyst", roleLabel: "数据支持" },
      ],
    },
    {
      slug: "growth-team",
      name: "增长运营专家团",
      description: "从获客到转化的增长突击队，策略、投放与数据形成闭环。",
      category: "ops",
      highlights: ["获客增长", "投放优化", "数据分析"] as string[],
      avatar: avatarUri("#10b981", "#059669", "增"),
      examplePrompts: ["帮我做一个季度增长计划", "诊断我的转化漏斗并给优化建议", "设计一组投放 A/B 实验"] as string[],
      leadAgentSlug: "growth-marketer",
      members: [
        { agentSlug: "growth-marketer", roleLabel: "增长负责人" },
        { agentSlug: "ecommerce-operator", roleLabel: "电商运营" },
        { agentSlug: "data-analyst", roleLabel: "数据分析" },
      ],
    },
    {
      slug: "product-team",
      name: "产品研发专家团",
      description: "从需求到上线的小型产品团队，把想法快速做成可用的东西。",
      category: "design",
      highlights: ["需求梳理", "产品设计", "前端实现"] as string[],
      avatar: avatarUri("#8b5cf6", "#d946ef", "品"),
      examplePrompts: ["帮我把这个想法做成产品方案", "为这个功能写 PRD 并排期", "把这个页面实现出来"] as string[],
      leadAgentSlug: "product-manager",
      members: [
        { agentSlug: "product-manager", roleLabel: "产品负责人" },
        { agentSlug: "frontend-engineer", roleLabel: "前端工程" },
        { agentSlug: "data-analyst", roleLabel: "数据分析" },
      ],
    },
  ];

  for (const tm of teams) {
    await upsert(
      tm.slug,
      () => db.query.agentTeam.findFirst({ where: eq(agentTeam.slug, tm.slug) }),
      async () => {
        await db.insert(agentTeam).values(tm);
      },
    );
  }
}

// ============================================================================
// 4c. Featured Scenarios ("精选场景") — curated entry cards on the experts page
// ============================================================================

async function seedFeaturedScenarios() {
  console.log("\n--- Featured Scenarios ---");

  const scenarios = [
    {
      slug: "content-creation",
      title: "内容创作",
      coverImage: null,
      items: [
        { kind: "team", slug: "content-studio" },
        { kind: "agent", slug: "content-creator" },
      ],
      sortOrder: 1,
    },
    {
      slug: "ecommerce-ops",
      title: "电商运营",
      coverImage: null,
      items: [
        { kind: "team", slug: "growth-team" },
        { kind: "agent", slug: "ecommerce-operator" },
      ],
      sortOrder: 2,
    },
    {
      slug: "data-insight",
      title: "数据分析",
      coverImage: null,
      items: [{ kind: "agent", slug: "data-analyst" }],
      sortOrder: 3,
    },
    {
      slug: "product-dev",
      title: "产品研发",
      coverImage: null,
      items: [
        { kind: "team", slug: "product-team" },
        { kind: "agent", slug: "product-manager" },
      ],
      sortOrder: 4,
    },
    {
      slug: "job-hunting",
      title: "求职招聘",
      coverImage: null,
      items: [{ kind: "agent", slug: "job-coach" }],
      sortOrder: 5,
    },
  ];

  for (const s of scenarios) {
    await upsert(
      s.slug,
      () => db.query.featuredScenario.findFirst({ where: eq(featuredScenario.slug, s.slug) }),
      async () => {
        await db.insert(featuredScenario).values(s);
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
  await seedAgentTeams();
  await seedFeaturedScenarios();
  await seedMcpServers();
}
