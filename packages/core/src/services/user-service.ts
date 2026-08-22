import type { UserProfile, UserSearchResult } from "@aibuddy/common";

import { AppError } from "@aibuddy/errors";
import { getLogger } from "@aibuddy/logger";
import type { UserRepository } from "../repositories/user-repository";

const log = getLogger("user-service");

export interface UserService {
  getProfile(userId: string): Promise<UserProfile>;
  updateProfile(userId: string, data: { name?: string; username?: string }): Promise<UserProfile>;
  /** Platform-specific: server uses better-auth, desktop is a no-op. */
  changePassword(_userId: string, _data: { currentPassword: string; newPassword: string }): Promise<void>;
  updateAvatar(userId: string, avatar: string): Promise<{ avatar: string }>;
  searchUsers(currentUserId: string, query: string): Promise<UserSearchResult[]>;
}

export function createUserService(repo: UserRepository): UserService {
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
