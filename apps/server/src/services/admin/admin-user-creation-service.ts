import { adminCreateUserSchema, type AdminCreateUserInput } from "@aibuddy/common";
import { AppError } from "@aibuddy/errors";

import { createLogger } from "@/lib/logger";
import type { AdminUserCreationRepository } from "@/repositories/admin-user-creation-repository";

interface AdminUserCreationDeps {
  repository: AdminUserCreationRepository;
  hashPassword: (password: string) => Promise<string>;
}

export interface AdminUserCreationService {
  createUser(input: AdminCreateUserInput, actorId: string): Promise<{ id: string }>;
}

export function createAdminUserCreationService({
  repository,
  hashPassword,
}: AdminUserCreationDeps): AdminUserCreationService {
  const log = createLogger("admin-user-creation");
  return {
    async createUser(input, actorId) {
      const { password, ...profile } = adminCreateUserSchema.parse(input);
      // Use Better Auth's credential hashing; never create a login session for the administrator.
      const passwordHash = await hashPassword(password);
      const result = await repository.createCredentialUser({ ...profile, passwordHash });
      if (result.status === "duplicate") throw AppError.conflict("A user with this email already exists");
      if (result.status === "missing_role") throw AppError.validation("The selected role is not configured");
      if (result.status === "missing_tier") throw AppError.validation("The selected tier is not configured");
      if (result.status !== "created") throw AppError.validation("Could not create user");
      log.info("admin.user.created", { actorId, userId: result.id, role: profile.role, tier: profile.tier });
      return { id: result.id };
    },
  };
}
