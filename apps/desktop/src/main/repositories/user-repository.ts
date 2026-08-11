import { eq } from "drizzle-orm";

import type { UserProfile, UserSearchResult } from "@aibuddy/common";
import type { UserRepository } from "@aibuddy/core";

import type { DesktopDatabase } from "../db";
import { userProfile } from "../db/schemas";

const LOCAL_USER_ID = "local-user";

function toUserProfile(row: typeof userProfile.$inferSelect): UserProfile {
  return {
    id: row.id,
    email: row.email,
    username: row.username,
    name: row.name,
    avatar: row.avatar,
    isInvited: true,
    isVerified: true,
    roles: [],
    primaryAuthMethod: "credentials",
    createdAt: new Date(row.createdAt).toISOString(),
    lastLoginAt: new Date(row.updatedAt).toISOString(),
  };
}

function ensureLocalUser(db: DesktopDatabase) {
  const existing = db.select().from(userProfile).where(eq(userProfile.id, LOCAL_USER_ID)).get();
  if (existing) return existing;

  const now = Date.now();
  db.insert(userProfile)
    .values({
      id: LOCAL_USER_ID,
      email: "local@aibuddy.desktop",
      username: "local",
      name: "Local User",
      avatar: null,
      createdAt: now,
      updatedAt: now,
    })
    .run();
  return db.select().from(userProfile).where(eq(userProfile.id, LOCAL_USER_ID)).get()!;
}

export function createUserRepository(db: DesktopDatabase): UserRepository {
  return {
    async getProfile() {
      return toUserProfile(ensureLocalUser(db));
    },

    async updateProfile(_userId, data) {
      ensureLocalUser(db);
      const now = Date.now();
      const updates: Record<string, unknown> = { updatedAt: now };
      if (data.name !== undefined) updates.name = data.name;
      if (data.username !== undefined) updates.username = data.username;

      db.update(userProfile)
        .set(updates as typeof userProfile.$inferInsert)
        .where(eq(userProfile.id, LOCAL_USER_ID))
        .run();

      return toUserProfile(db.select().from(userProfile).where(eq(userProfile.id, LOCAL_USER_ID)).get()!);
    },

    async checkUsernameAvailable() {
      return true; // Single user — always available
    },

    async updateAvatar(_userId, avatar) {
      ensureLocalUser(db);
      db.update(userProfile)
        .set({ avatar, updatedAt: Date.now() } as typeof userProfile.$inferInsert)
        .where(eq(userProfile.id, LOCAL_USER_ID))
        .run();
      return { avatar };
    },

    async searchUsers(): Promise<UserSearchResult[]> {
      // Single-user desktop: no directory to search. Web-only feature.
      return [];
    },
  };
}
