import { and, asc, eq, ilike, ne, or } from "drizzle-orm";

import type { UserRepository } from "@aibuddy/backend";

import type { Database } from "@/db";
import { user } from "@/db/schemas";
import { toUserProfile } from "@/mappers/user-mapper";

export function createUserRepository(db: Database): UserRepository {
  return {
    async getProfile(userId) {
      const record = await db.query.user.findFirst({
        where: eq(user.id, userId),
        with: { roleMappings: { with: { role: true } } },
      });
      if (!record) return null;
      const roles = record.roleMappings?.map((m) => m.role) ?? [];
      return toUserProfile(record, roles);
    },

    async updateProfile(userId, data) {
      const updates: Record<string, unknown> = { updatedAt: new Date() };
      if (data.name !== undefined) updates.name = data.name;
      if (data.username !== undefined) updates.username = data.username;

      await db.update(user).set(updates).where(eq(user.id, userId));

      const record = await db.query.user.findFirst({
        where: eq(user.id, userId),
        with: { roleMappings: { with: { role: true } } },
      });
      const roles = record!.roleMappings?.map((m) => m.role) ?? [];
      return toUserProfile(record!, roles);
    },

    async checkUsernameAvailable(username, excludeUserId) {
      const existing = await db.query.user.findFirst({
        where: (u, { and, eq: eql, ne }) => and(eql(u.username, username), ne(u.id, excludeUserId)),
      });
      return !existing;
    },

    async updateAvatar(userId, avatar) {
      const [updated] = await db
        .update(user)
        .set({ image: avatar, updatedAt: new Date() })
        .where(eq(user.id, userId))
        .returning();
      return { avatar: updated.image! };
    },

    async searchUsers(query, limit, excludeUserId) {
      const like = `%${query}%`;
      const rows = await db
        .select({
          id: user.id,
          name: user.name,
          email: user.email,
          username: user.username,
          avatar: user.image,
        })
        .from(user)
        .where(
          and(
            ne(user.id, excludeUserId),
            or(ilike(user.name, like), ilike(user.email, like), ilike(user.username, like)),
          ),
        )
        .orderBy(asc(user.name))
        .limit(limit);
      return rows;
    },
  };
}
