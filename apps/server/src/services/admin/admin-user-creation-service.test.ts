import assert from "node:assert/strict";
import { test } from "node:test";
import { hashPassword, verifyPassword } from "better-auth/crypto";

import { adminCreateUserSchema } from "@aibuddy/common";
import { AppError } from "@aibuddy/errors";

import type { AdminUserCreationRepository, UserCreationResult } from "@/repositories/admin-user-creation-repository";

import { createAdminUserCreationService } from "./admin-user-creation-service";

const input = {
  email: " Person@Example.COM ",
  password: "test-secret-123",
  role: "user" as const,
  tier: "free" as const,
};

test("validates privileged fields and defaults without trimming passwords", () => {
  const parsed = adminCreateUserSchema.parse({ email: input.email, password: " 12345678 " });
  assert.equal(parsed.email, "person@example.com");
  assert.equal(parsed.password, " 12345678 ");
  assert.equal(parsed.role, "user");
  assert.equal(parsed.tier, "free");
  for (const patch of [
    { role: "root" },
    { tier: "unknown" },
    { password: "short" },
    { password: "a".repeat(129) },
    { email: "invalid" },
    { emailVerified: true },
  ]) {
    assert.equal(adminCreateUserSchema.safeParse({ ...input, ...patch }).success, false);
  }
});

test("stores only a Better Auth compatible hash and returns only the new ID", async () => {
  let stored: Parameters<AdminUserCreationRepository["createCredentialUser"]>[0] | undefined;
  const service = createAdminUserCreationService({
    hashPassword,
    repository: {
      async createCredentialUser(value) {
        stored = value;
        return { status: "created", id: "new-user" };
      },
    },
  });
  assert.deepEqual(await service.createUser(input, "admin-id"), { id: "new-user" });
  assert.ok(stored);
  assert.equal(stored.email, "person@example.com");
  assert.equal("password" in stored, false);
  assert.notEqual(stored.passwordHash, input.password);
  assert.equal(await verifyPassword({ hash: stored.passwordHash, password: input.password }), true);
  assert.equal(await verifyPassword({ hash: stored.passwordHash, password: "wrong" }), false);
});

test("duplicate email and missing configuration produce business errors", async () => {
  for (const status of ["duplicate", "missing_role", "missing_tier"] as const) {
    const service = createAdminUserCreationService({
      hashPassword: async () => "hash",
      repository: {
        async createCredentialUser(): Promise<UserCreationResult> {
          return { status };
        },
      },
    });
    await assert.rejects(
      service.createUser(input, "admin-id"),
      (error: unknown) => error instanceof AppError && error.status === (status === "duplicate" ? 409 : 400),
    );
  }
});

test("invalid input never reaches hashing or storage", async () => {
  const service = createAdminUserCreationService({
    hashPassword: async () => {
      assert.fail("must not hash");
    },
    repository: {
      async createCredentialUser() {
        assert.fail("must not insert");
      },
    },
  });
  await assert.rejects(service.createUser({ ...input, password: "short" }, "admin-id"));
});
