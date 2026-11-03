/**
 * Database seed script for Aibuddy — DEVELOPMENT / DEMO ONLY.
 *
 * Runs the production-safe base catalog (bootstrapCore: models, tiers, roles,
 * RBAC, built-in agents, system MCP) AND then the demo-only data that must NEVER
 * reach production: fixed-password test accounts, invitation codes, demo
 * candidates, imported companies/jobs.
 *
 * For production use `pnpm db:bootstrap:prod` (base catalog only). This script
 * refuses to run when NODE_ENV=production.
 *
 * Usage: pnpm db:seed
 */

import "dotenv/config";

import { hashPassword } from "better-auth/crypto";
import { eq, isNull } from "drizzle-orm";

import { db } from "../src/db";
import {
  account,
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
  opportunity,
  rbacOrg,
  rbacUserRole,
  signal,
  user,
} from "../src/db/schemas";
import { IMPORT_COMPANIES, IMPORT_JOBS, IMPORT_PROBE_USCC } from "./company-jobs-seed-data";
import { bootstrapCore, upsert } from "./seed/bootstrap-core";
import { CAREER_CANDIDATE, POOL_CANDIDATE_IDS, POOL_CANDIDATES } from "./talent-seed-data";

// ============================================================================
// Demo users (admin + test) — fixed passwords, NEVER for production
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
        const newId = crypto.randomUUID();

        // Insert user (better-auth core table)
        await db.insert(user).values({
          id: newId,
          email: u.email,
          name: u.name,
          username: u.username,
          emailVerified: true,
          isInvited: true,
        });

        // Insert credential account (better-auth stores password here)
        await db.insert(account).values({
          id: crypto.randomUUID(),
          userId: newId,
          accountId: newId,
          providerId: "credential",
          password: hash,
        });
      },
    );
    // Ensure role grant — runs whether user was just created or already existed.
    // Uses ON CONFLICT DO NOTHING so it's safe to re-run (idempotent).
    const existing = await db.query.user.findFirst({ where: eq(user.email, u.email) });
    if (existing) {
      await db
        .insert(rbacUserRole)
        .values({ userId: existing.id, roleId: u.roleName, source: "manual", reviewStatus: "ok" })
        .onConflictDoNothing();
    }
  }

  console.log("\n  Accounts:");
  console.log("    admin@aibuddy.day / admin@123");
  console.log("    user1@aibuddy.day / aibuddy@123");
  console.log("    user2@aibuddy.day / aibuddy@123");
  console.log("    guest@aibuddy.day / aibuddy@123");
}

// ============================================================================
// Demo invitation codes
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
// Demo career data — companies / signals / opportunities (recruiting BD radar)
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

// ============================================================================
// Demo RBAC org hierarchy — a mock company department tree for the admin orgs page
// ============================================================================

async function seedRbacOrgs() {
  console.log("\n--- RBAC Orgs ---");

  const orgs = [
    { id: "root", name: "根组织", parentId: null, path: "/root/", sort: 0 },
    { id: "tech", name: "技术部", parentId: "root", path: "/root/tech/", sort: 1 },
    { id: "tech-fe", name: "前端组", parentId: "tech", path: "/root/tech/tech-fe/", sort: 1 },
    { id: "tech-be", name: "后端组", parentId: "tech", path: "/root/tech/tech-be/", sort: 2 },
    { id: "tech-infra", name: "基础设施", parentId: "tech", path: "/root/tech/tech-infra/", sort: 3 },
    { id: "product", name: "产品部", parentId: "root", path: "/root/product/", sort: 2 },
    { id: "design", name: "设计部", parentId: "root", path: "/root/design/", sort: 3 },
    { id: "ops", name: "运营部", parentId: "root", path: "/root/ops/", sort: 4 },
    { id: "ops-hr", name: "人力资源", parentId: "ops", path: "/root/ops/ops-hr/", sort: 1 },
    { id: "ops-finance", name: "财务", parentId: "ops", path: "/root/ops/ops-finance/", sort: 2 },
    { id: "sales", name: "销售市场部", parentId: "root", path: "/root/sales/", sort: 5 },
    { id: "sales-bd", name: "商务拓展", parentId: "sales", path: "/root/sales/sales-bd/", sort: 1 },
    { id: "sales-mkt", name: "市场营销", parentId: "sales", path: "/root/sales/sales-mkt/", sort: 2 },
  ];

  for (const o of orgs) {
    await upsert(
      `org:${o.id}`,
      () => db.query.rbacOrg.findFirst({ where: eq(rbacOrg.id, o.id) }),
      async () => {
        await db.insert(rbacOrg).values(o);
      },
    );
  }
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

// ============================================================================
// Main
// ============================================================================

async function main() {
  console.log("Seeding Aibuddy database (dev/demo)...");

  if (process.env.NODE_ENV === "production") {
    console.error("Cannot seed in production! Use `pnpm db:bootstrap:prod` for the base catalog.");
    process.exit(1);
  }

  try {
    // Production-safe base catalog (shared with db:bootstrap:prod).
    await bootstrapCore();

    // Demo-only data — dev/demo environments only.
    await seedUsers();
    await seedInvitationCodes();
    await seedRbacOrgs();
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
