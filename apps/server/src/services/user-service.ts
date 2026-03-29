import { eq } from "drizzle-orm";

import type { UserProfile } from "@zapvol/common";

import { AppError } from "@/lib/app-error";
import type { Database } from "@/db";
import { user } from "@/db/schema";
import { toUserProfile } from "@/mappers/user-mapper";

export function createUserService(db: Database) {
  /** Fetch user with roles via relation query, throw NOT_FOUND if missing */
  async function getUserWithRoles(userId: string) {
    const record = await db.query.user.findFirst({
      where: eq(user.id, userId),
      with: {
        roleMappings: {
          with: { role: true },
        },
      },
    });

    if (!record) throw AppError.notFound("User not found");

    const roles = record.roleMappings?.map((m) => m.role) ?? [];
    return { user: record, roles };
  }

  return {
    async getMe(userId: string): Promise<UserProfile> {
      const result = await getUserWithRoles(userId);
      return toUserProfile(result.user, result.roles);
    },

    async updateProfile(userId: string, data: { name?: string; username?: string }): Promise<UserProfile> {
      // Validate username uniqueness
      if (data.username) {
        const existing = await db.query.user.findFirst({
          where: (u, { and, eq: eql, ne }) => and(eql(u.username, data.username!), ne(u.id, userId)),
        });
        if (existing) throw AppError.conflict("Username already taken");
      }

      const updates: Record<string, unknown> = { updatedAt: new Date() };
      if (data.name !== undefined) updates.name = data.name;
      if (data.username !== undefined) updates.username = data.username;

      const [updated] = await db.update(user).set(updates).where(eq(user.id, userId)).returning();

      if (!updated) throw AppError.notFound("User not found");

      const result = await getUserWithRoles(userId);
      return toUserProfile(result.user, result.roles);
    },

    async changePassword(userId: string, _data: { currentPassword: string; newPassword: string }): Promise<null> {
      const record = await db.query.user.findFirst({
        where: eq(user.id, userId),
      });

      if (!record) throw AppError.notFound("User not found");

      // TODO: integrate with better-auth changePassword API
      return null;
    },

    async updateAvatar(userId: string, avatar: string): Promise<{ avatar: string }> {
      const [updated] = await db
        .update(user)
        .set({ image: avatar, updatedAt: new Date() })
        .where(eq(user.id, userId))
        .returning();

      if (!updated) throw AppError.notFound("User not found");

      return { avatar: updated.image! };
    },
  };
}

export type UserService = ReturnType<typeof createUserService>;
