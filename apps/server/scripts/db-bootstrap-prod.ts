/**
 * Production bootstrap — the ONLY seed safe to run against a production database.
 *
 * Runs the production-safe base catalog (models, tiers, roles, RBAC, built-in
 * agents, system MCP) via bootstrapCore(). Idempotent — safe to re-run whenever
 * the base catalog changes.
 *
 * It creates NO fixed-password accounts, invite codes, or demo data (that is
 * db:seed, which refuses to run in production).
 *
 * First admin (optional, §0.5): if BOOTSTRAP_ADMIN_EMAIL is set, an admin user is
 * created with the `admin` role. The password comes from BOOTSTRAP_ADMIN_PASSWORD,
 * or a random one is generated and printed ONCE. Never a hardcoded default.
 *
 * Usage:
 *   DATABASE_URL=... pnpm --filter=@aibuddy/server db:bootstrap:prod
 *   BOOTSTRAP_ADMIN_EMAIL=you@example.com DATABASE_URL=... pnpm ... db:bootstrap:prod
 */

import "dotenv/config";

import { randomBytes, randomUUID } from "node:crypto";

import { hashPassword } from "better-auth/crypto";
import { eq } from "drizzle-orm";

import { db } from "../src/db";
import { account, rbacRole, rbacUserRole, user } from "../src/db/schemas";
import { bootstrapCore, upsert } from "./seed/bootstrap-core";

/** Create the first admin from env, with a random password when none is provided. */
async function ensureFirstAdmin(): Promise<void> {
  const email = process.env.BOOTSTRAP_ADMIN_EMAIL?.trim();
  if (!email) {
    console.log("\n--- First admin ---");
    console.log("  skip: set BOOTSTRAP_ADMIN_EMAIL to create the first admin");
    return;
  }

  console.log("\n--- First admin ---");
  const provided = process.env.BOOTSTRAP_ADMIN_PASSWORD?.trim();
  const password = provided || randomBytes(18).toString("base64url");

  await upsert(
    `admin ${email}`,
    () => db.query.user.findFirst({ where: eq(user.email, email) }),
    async () => {
      const hash = await hashPassword(password);
      const userId = randomUUID();

      await db.insert(user).values({
        id: userId,
        email,
        name: "Admin",
        emailVerified: true,
      });
      await db.insert(account).values({
        id: randomUUID(),
        userId,
        accountId: userId,
        providerId: "credential",
        password: hash,
      });

      // rbacRole.id IS the code key — "admin" is always the PK
      const adminRole = await db.query.rbacRole.findFirst({ where: eq(rbacRole.id, "admin") });
      if (!adminRole) throw new Error("admin role missing — bootstrapCore() must run first");
      await db.insert(rbacUserRole).values({ userId, roleId: adminRole.id, source: "manual" });

      if (!provided) {
        console.log(`\n  Generated admin password for ${email} (store it now, shown once):`);
        console.log(`    ${password}\n`);
      }
    },
  );
}

async function main() {
  console.log("Bootstrapping Aibuddy production base data...");

  try {
    await bootstrapCore();
    await ensureFirstAdmin();

    console.log("\nBootstrap complete.");
    process.exit(0);
  } catch (error) {
    console.error("\nBootstrap failed:", error);
    process.exit(1);
  }
}

void main();
