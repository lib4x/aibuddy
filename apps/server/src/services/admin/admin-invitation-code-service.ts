import { eq } from "drizzle-orm";

import { AppError } from "@aibuddy/backend";

import { createLogger } from "@/lib/logger";
import type { Database } from "@/db";
import { invitationCode } from "@/db/schemas";
import { toAdminInvitationCode, toAdminInvitationCodeSummary } from "@/mappers/admin-mapper";

const log = createLogger("admin-invitation-code");

export function createAdminInvitationCodeService(db: Database) {
  return {
    async listInvitationCodes() {
      const rows = await db.query.invitationCode.findMany({
        orderBy: (ic, { desc }) => desc(ic.createdAt),
        with: { usages: true },
      });
      return rows.map(toAdminInvitationCode);
    },

    async createInvitationCodes(
      adminUserId: string,
      data: {
        count: number;
        type?: string;
        maxUses?: number;
        expiresAt?: string;
        note?: string;
      },
    ) {
      const count = Math.min(Math.max(data.count || 1, 1), 1000);
      const codes: string[] = [];

      for (let i = 0; i < count; i++) {
        codes.push(crypto.randomUUID().replace(/-/g, "").slice(0, 16).toUpperCase());
      }

      const rows = await db
        .insert(invitationCode)
        .values(
          codes.map((code) => ({
            code,
            type: data.type ?? "general",
            maxUses: data.maxUses ?? 1,
            expiresAt: data.expiresAt ? new Date(data.expiresAt) : null,
            note: data.note ?? null,
            createdBy: adminUserId,
          })),
        )
        .returning();

      log.info("admin.invitationCode.created", { count: rows.length });
      return rows.map(toAdminInvitationCodeSummary);
    },

    async updateInvitationCode(id: string, data: { isActive?: boolean; note?: string }) {
      const existing = await db.query.invitationCode.findFirst({
        where: eq(invitationCode.id, id),
      });
      if (!existing) {
        log.error("admin.invitationCode.notFound", { invitationCodeId: id });
        throw AppError.notFound("Invitation code not found");
      }

      const updates: Record<string, unknown> = {};
      if (data.isActive !== undefined) updates.isActive = data.isActive;
      if (data.note !== undefined) updates.note = data.note;

      await db.update(invitationCode).set(updates).where(eq(invitationCode.id, id));

      return null;
    },
  };
}
