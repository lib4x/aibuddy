import type { UserProfile, UserSearchResult } from "@aibuddy/common";

export interface UserRepository {
  getProfile(userId: string): Promise<UserProfile | null>;
  updateProfile(userId: string, data: { name?: string; username?: string }): Promise<UserProfile>;
  checkUsernameAvailable(username: string, excludeUserId: string): Promise<boolean>;
  updateAvatar(userId: string, avatar: string): Promise<{ avatar: string }>;
  /** Search users by name / username / email. `excludeUserId` keeps the caller out of their own results. */
  searchUsers(query: string, limit: number, excludeUserId: string): Promise<UserSearchResult[]>;
}
