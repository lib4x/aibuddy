import assert from "node:assert/strict";
import { test } from "node:test";

import type { Database } from "@/db";
import { account, rbacUserRole, user, userSubscription } from "@/db/schemas";

import { createAdminUserCreationRepository } from "./admin-user-creation-repository";

function setup(
  options: {
    existing?: boolean;
    conflict?: boolean;
    missingRole?: boolean;
    missingTier?: boolean;
    failAt?: number;
  } = {},
) {
  const committed: { table: unknown; value: Record<string, unknown> }[] = [];
  let rolledBack = false;
  const database = {
    async transaction<T>(callback: (tx: unknown) => Promise<T>) {
      const pending: typeof committed = [];
      const tx = {
        query: {
          user: { findFirst: async () => (options.existing ? { id: "existing" } : undefined) },
          rbacRole: { findFirst: async () => (options.missingRole ? undefined : { id: "user" }) },
          tierConfig: { findFirst: async () => (options.missingTier ? undefined : { tier: "free" }) },
        },
        insert(table: unknown) {
          return {
            values(value: Record<string, unknown>) {
              if (options.failAt === pending.length + 1) throw new Error("write failed");
              if (table === user && options.conflict)
                return { onConflictDoNothing: () => ({ returning: async () => [] }) };
              pending.push({ table, value });
              return { onConflictDoNothing: () => ({ returning: async () => [{ id: value.id }] }) };
            },
          };
        },
      };
      try {
        const result = await callback(tx);
        committed.push(...pending);
        return result;
      } catch (error) {
        rolledBack = true;
        throw error;
      }
    },
  };
  return {
    repo: createAdminUserCreationRepository(database as unknown as Database),
    committed,
    get rolledBack() {
      return rolledBack;
    },
  };
}
const input = { email: "person@example.com", passwordHash: "hash-only", role: "user" as const, tier: "free" as const };

test("creates all four records in one transaction without a login session", async () => {
  const state = setup();
  const result = await state.repo.createCredentialUser(input);
  assert.equal(result.status, "created");
  assert.deepEqual(
    state.committed.map((entry) => entry.table),
    [user, account, rbacUserRole, userSubscription],
  );
  assert.equal(state.committed[0].value.emailVerified, false);
  assert.equal(state.committed[0].value.name, "person");
  assert.equal(state.committed[1].value.providerId, "credential");
  assert.equal(state.committed[1].value.accountId, state.committed[0].value.id);
  assert.equal(state.committed[1].value.password, "hash-only");
  assert.equal(state.committed[3].value.source, "manual");
});

test("duplicate and unconfigured roles or tiers do not insert records", async () => {
  for (const options of [{ existing: true }, { conflict: true }, { missingRole: true }, { missingTier: true }]) {
    const state = setup(options);
    assert.notEqual((await state.repo.createCredentialUser(input)).status, "created");
    assert.equal(state.committed.length, 0);
  }
});

test("credential, role and subscription failures propagate and roll back the transaction", async () => {
  for (const failAt of [2, 3, 4]) {
    const state = setup({ failAt });
    await assert.rejects(state.repo.createCredentialUser(input), /write failed/);
    assert.equal(state.rolledBack, true);
    assert.equal(state.committed.length, 0);
  }
});
