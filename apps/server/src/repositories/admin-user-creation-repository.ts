import { randomUUID } from "node:crypto";
import { eq, sql } from "drizzle-orm";

import type { AdminCreateUserInput } from "@aibuddy/common";

import type { Database } from "@/db";
import { account, rbacRole, rbacUserRole, tierConfig, user, userSubscription } from "@/db/schemas";

export type UserCreationResult =
  | { status: "created"; id: string }
  | { status: "duplicate" | "missing_role" | "missing_tier" };

export interface AdminUserCreationRepository {
  createCredentialUser(
    input: Omit<AdminCreateUserInput, "password"> & { passwordHash: string },
  ): Promise<UserCreationResult>;
}

export function createAdminUserCreationRepository(db: Database): AdminUserCreationRepository {
  return {
    createCredentialUser(input) {
      return db.transaction(async (tx): Promise<UserCreationResult> => {
        const existing = await tx.query.user.findFirst({
          where: sql`lower(${user.email}) = ${input.email}`,
          columns: { id: true },
        });
        if (existing) return { status: "duplicate" };
        // role.id is the code key
        const targetRole = await tx.query.rbacRole.findFirst({ where: eq(rbacRole.id, input.role) });
        if (!targetRole) return { status: "missing_role" };
        const tier = await tx.query.tierConfig.findFirst({ where: eq(tierConfig.tier, input.tier) });
        if (!tier) return { status: "missing_tier" };
        const id = randomUUID();
        const inserted = await tx
          .insert(user)
          .values({ id, email: input.email, name: input.name || input.email.split("@")[0], emailVerified: false })
          .onConflictDoNothing({ target: user.email })
          .returning({ id: user.id });
        if (!inserted.length) return { status: "duplicate" };
        await tx.insert(account).values({
          id: randomUUID(),
          userId: id,
          accountId: id,
          providerId: "credential",
          password: input.passwordHash,
        });
        await tx.insert(rbacUserRole).values({ userId: id, roleId: targetRole.id, source: "manual" });
        await tx.insert(userSubscription).values({ userId: id, tier: input.tier, source: "manual" });
        return { status: "created", id };
      });
    },
  };
}
