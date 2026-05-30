import type { UserProfile, UserSearchResult } from "@zapvol/common";

import { AppError } from "../app-error";
import type { Logger } from "../logger";
import { noopLogger } from "../logger";
import type { UserRepository } from "../repositories/user-repository";

export function createUserService(repo: UserRepository, log: Logger = noopLogger) {
  return {
    async getProfile(userId: string): Promise<UserProfile> {
      const profile = await repo.getProfile(userId);
      if (!profile) throw AppError.notFound("User not found");
      return profile;
    },

    async updateProfile(userId: string, data: { name?: string; username?: string }): Promise<UserProfile> {
      if (data.username) {
        const available = await repo.checkUsernameAvailable(data.username, userId);
        if (!available) throw AppError.conflict("Username already taken");
      }

      const result = await repo.updateProfile(userId, data);
      log.info("user.profileUpdated", { userId });
      return result;
    },

    async changePassword(_userId: string, _data: { currentPassword: string; newPassword: string }): Promise<void> {
      // Platform-specific: server uses better-auth, desktop is no-op
    },

    async updateAvatar(userId: string, avatar: string): Promise<{ avatar: string }> {
      const result = await repo.updateAvatar(userId, avatar);
      log.info("user.avatarUpdated", { userId });
      return result;
    },

    async searchUsers(currentUserId: string, query: string): Promise<UserSearchResult[]> {
      const q = query.trim();
      if (q.length < 2) return [];
      return repo.searchUsers(q, 20, currentUserId);
    },
  };
}

export type UserService = ReturnType<typeof createUserService>;
