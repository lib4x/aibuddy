import { and, desc, eq } from "drizzle-orm";

import { AppError } from "@zapvol/backend";

import { createLogger } from "@/lib/logger";
import type { Database } from "@/db";
import { session } from "@/db/schemas";

const log = createLogger("admin-session");

export interface AdminSessionItem {
  id: string;
  createdAt: string;
  /** better-auth bumps `updatedAt` on each authenticated request, so this is
   *  effectively "last seen" for the session. */
  lastSeenAt: string;
  expiresAt: string;
  ipAddress: string | null;
  userAgent: string | null;
}

function toAdminSession(row: typeof session.$inferSelect): AdminSessionItem {
  return {
    id: row.id,
    createdAt: row.createdAt.toISOString(),
    lastSeenAt: row.updatedAt.toISOString(),
    expiresAt: row.expiresAt.toISOString(),
    ipAddress: row.ipAddress,
    userAgent: row.userAgent,
  };
}

export function createAdminSessionService(db: Database) {
  return {
    async listUserSessions(userId: string): Promise<AdminSessionItem[]> {
      const rows = await db.query.session.findMany({
        where: eq(session.userId, userId),
        orderBy: desc(session.updatedAt),
      });
      return rows.map(toAdminSession);
    },

    async revokeUserSession(userId: string, sessionId: string): Promise<void> {
      const deleted = await db
        .delete(session)
        .where(and(eq(session.id, sessionId), eq(session.userId, userId)))
        .returning({ id: session.id });
      if (deleted.length === 0) throw AppError.notFound("Session not found");
      log.info("admin.session.revoked", { userId, sessionId });
    },

    async revokeAllUserSessions(userId: string): Promise<{ revoked: number }> {
      const result = await db.delete(session).where(eq(session.userId, userId)).returning({ id: session.id });
      log.info("admin.sessions.revokedAll", { userId, count: result.length });
      return { revoked: result.length };
    },
  };
}
