import { and, asc, desc, eq, ilike, or, sql } from "drizzle-orm";

import { AppError } from "@/lib/app-error";
import type { Database } from "@/db";
import {
  creditBalance,
  creditLedger,
  invitationCode,
  mcpServer,
  model,
  role,
  tierConfig,
  user,
  userRole,
  userSubscription,
} from "@/db/schema";
import {
  toAdminInvitationCode,
  toAdminInvitationCodeSummary,
  toAdminModel,
  toAdminModelSummary,
  toAdminTierConfig,
  toAdminUser,
} from "@/mappers/admin-mapper";

// ============================================================================
// OpenRouter lookup (in-memory cache)
// ============================================================================

interface OpenRouterModel {
  id: string;
  name: string;
  description: string | null;
  pricing: { prompt: string; completion: string } | null;
  context_length: number | null;
  top_provider: { max_completion_tokens: number | null } | null;
  architecture: { modality: string; input_modalities: string[]; output_modalities: string[] } | null;
}

let cachedOpenRouterModels: OpenRouterModel[] | null = null;
let openRouterCacheExpiresAt = 0;

async function getOpenRouterModels(): Promise<OpenRouterModel[]> {
  if (cachedOpenRouterModels && Date.now() < openRouterCacheExpiresAt) {
    return cachedOpenRouterModels;
  }
  const res = await fetch("https://openrouter.ai/api/v1/models", {
    headers: { "Content-Type": "application/json" },
  });
  if (!res.ok) throw new Error(`OpenRouter API error: ${res.status}`);
  const { data } = (await res.json()) as { data: OpenRouterModel[] };
  cachedOpenRouterModels = data;
  openRouterCacheExpiresAt = Date.now() + 60 * 60 * 1000; // 1 hour
  return data;
}

export function createAdminService(db: Database) {
  return {
    // ========================================================================
    // Users
    // ========================================================================

    async listUsers(query: { page: number; pageSize: number; search?: string; sortBy: string; sortOrder: string }) {
      const { page, pageSize, search, sortBy, sortOrder } = query;
      const offset = (page - 1) * pageSize;

      const conditions = search
        ? or(ilike(user.email, `%${search}%`), ilike(user.name, `%${search}%`), ilike(user.username, `%${search}%`))
        : undefined;

      const orderFn = sortOrder === "asc" ? asc : desc;
      const orderCol =
        sortBy === "email"
          ? user.email
          : sortBy === "name"
            ? user.name
            : sortBy === "lastLoginAt"
              ? user.lastLoginAt
              : user.createdAt;

      const rows = await db.query.user.findMany({
        where: conditions,
        orderBy: orderFn(orderCol),
        limit: pageSize,
        offset,
        with: {
          roleMappings: { with: { role: true } },
          subscription: true,
        },
      });

      const [{ count }] = await db
        .select({ count: sql<number>`count(*)::int` })
        .from(user)
        .where(conditions);

      return {
        items: rows.map(toAdminUser),
        total: count,
        page,
        pageSize,
      };
    },

    async updateUser(id: string, data: { name?: string; isVerified?: boolean; roles?: string[]; tier?: string }) {
      const existing = await db.query.user.findFirst({ where: eq(user.id, id) });
      if (!existing) throw AppError.notFound("User not found");

      // Update basic fields
      const updates: Record<string, unknown> = { updatedAt: new Date() };
      if (data.name !== undefined) updates.name = data.name;
      if (data.isVerified !== undefined) updates.isVerified = data.isVerified;

      await db.update(user).set(updates).where(eq(user.id, id));

      // Sync roles
      if (data.roles !== undefined) {
        await db.delete(userRole).where(eq(userRole.userId, id));
        if (data.roles.length > 0) {
          const targetRoles = await db.query.role.findMany({
            where: or(...data.roles.map((name) => eq(role.name, name))),
          });
          if (targetRoles.length > 0) {
            await db.insert(userRole).values(targetRoles.map((r) => ({ userId: id, roleId: r.id })));
          }
        }
      }

      // Upsert subscription tier
      if (data.tier !== undefined) {
        const existingSub = await db.query.userSubscription.findFirst({
          where: eq(userSubscription.userId, id),
        });
        if (existingSub) {
          await db
            .update(userSubscription)
            .set({ tier: data.tier, source: "manual", updatedAt: new Date() })
            .where(eq(userSubscription.id, existingSub.id));
        } else {
          await db.insert(userSubscription).values({ userId: id, tier: data.tier, source: "manual" });
        }
      }

      return null;
    },

    // ========================================================================
    // Models
    // ========================================================================

    async listModels() {
      const rows = await db.query.model.findMany({
        orderBy: (m, { asc }) => asc(m.sortOrder),
      });
      return rows.map(toAdminModel);
    },

    async createModel(data: Record<string, unknown>) {
      const [row] = await db
        .insert(model)
        .values(data as typeof model.$inferInsert)
        .returning();
      return toAdminModelSummary(row);
    },

    async updateModel(id: string, data: Record<string, unknown>) {
      const existing = await db.query.model.findFirst({ where: eq(model.id, id) });
      if (!existing) throw AppError.notFound("Model not found");

      const [updated] = await db
        .update(model)
        .set({ ...data, updatedAt: new Date() } as Partial<typeof model.$inferInsert>)
        .where(eq(model.id, id))
        .returning();

      return toAdminModelSummary(updated);
    },

    async deleteModel(id: string) {
      // Check tier config references
      const refs = await db
        .select({ tier: tierConfig.tier })
        .from(tierConfig)
        .where(or(eq(tierConfig.defaultModelId, id), eq(tierConfig.compactionModelId, id)));

      if (refs.length > 0) {
        const tiers = refs.map((r) => r.tier).join(", ");
        throw AppError.conflict(`Cannot delete: model is referenced by tier config(s): ${tiers}`);
      }

      const [deleted] = await db.delete(model).where(eq(model.id, id)).returning();
      if (!deleted) throw AppError.notFound("Model not found");

      return null;
    },

    async lookupModel(openRouterId: string) {
      let models: OpenRouterModel[];
      try {
        models = await getOpenRouterModels();
      } catch (e) {
        throw AppError.validation(`Failed to fetch OpenRouter models: ${(e as Error).message}`);
      }

      const found = models.find((m) => m.id === openRouterId);
      if (!found) {
        throw AppError.notFound(`Model "${openRouterId}" not found on OpenRouter (searched ${models.length} models)`);
      }

      const slashIdx = found.id.indexOf("/");
      const providerSlug = slashIdx > 0 ? found.id.slice(0, slashIdx) : found.id;
      const slug = slashIdx > 0 ? found.id.slice(slashIdx + 1) : found.id;

      const inputPrice = found.pricing?.prompt ? parseFloat(found.pricing.prompt) * 1_000_000 : 0;
      const outputPrice = found.pricing?.completion ? parseFloat(found.pricing.completion) * 1_000_000 : 0;

      const capabilities: Record<string, boolean> = { tools: true };
      if (found.architecture?.input_modalities?.includes("image")) {
        capabilities.vision = true;
      }

      return {
        slug,
        name: found.name,
        description: found.description ?? "",
        provider: providerSlug,
        gatewayModelId: found.id,
        providers: [providerSlug],
        contextWindow: found.context_length ?? 128000,
        maxOutput: found.top_provider?.max_completion_tokens ?? 4096,
        inputPrice: Math.round(inputPrice * 10000) / 10000,
        outputPrice: Math.round(outputPrice * 10000) / 10000,
        threshold: 0.8,
        capabilities,
      };
    },

    // ========================================================================
    // Tier Configs
    // ========================================================================

    async listTierConfigs() {
      const rows = await db.query.tierConfig.findMany({
        orderBy: (t, { asc }) => asc(t.sortOrder),
      });
      return rows.map(toAdminTierConfig);
    },

    async updateTierConfig(tier: string, data: Record<string, unknown>) {
      const existing = await db.query.tierConfig.findFirst({
        where: eq(tierConfig.tier, tier),
      });
      if (!existing) throw AppError.notFound("Tier config not found");

      await db
        .update(tierConfig)
        .set({ ...data, updatedAt: new Date() } as Partial<typeof tierConfig.$inferInsert>)
        .where(eq(tierConfig.tier, tier));

      return null;
    },

    // ========================================================================
    // Invitation Codes
    // ========================================================================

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

      return rows.map(toAdminInvitationCodeSummary);
    },

    async updateInvitationCode(id: string, data: { isActive?: boolean; note?: string }) {
      const existing = await db.query.invitationCode.findFirst({
        where: eq(invitationCode.id, id),
      });
      if (!existing) throw AppError.notFound("Invitation code not found");

      const updates: Record<string, unknown> = {};
      if (data.isActive !== undefined) updates.isActive = data.isActive;
      if (data.note !== undefined) updates.note = data.note;

      await db.update(invitationCode).set(updates).where(eq(invitationCode.id, id));

      return null;
    },

    // ========================================================================
    // Credits
    // ========================================================================

    async adjustCredits(data: { userId: string; amount: number; description: string }) {
      // Get or create balance
      let balance = await db.query.creditBalance.findFirst({
        where: eq(creditBalance.userId, data.userId),
      });

      if (!balance) {
        const [created] = await db.insert(creditBalance).values({ userId: data.userId, credits: 0 }).returning();
        balance = created;
      }

      const newCredits = balance.credits + data.amount;

      // Update balance
      await db
        .update(creditBalance)
        .set({ credits: newCredits, updatedAt: new Date() })
        .where(eq(creditBalance.userId, data.userId));

      // Record ledger entry
      await db.insert(creditLedger).values({
        userId: data.userId,
        type: "adjust",
        amount: data.amount,
        balanceAfter: newCredits,
        description: data.description,
      });

      return { credits: newCredits };
    },

    // ========================================================================
    // Subscriptions
    // ========================================================================

    async setSubscription(data: { userId: string; tier: string; source?: string; expiresAt?: string }) {
      const existing = await db.query.userSubscription.findFirst({
        where: eq(userSubscription.userId, data.userId),
      });

      if (existing) {
        await db
          .update(userSubscription)
          .set({
            tier: data.tier,
            source: data.source ?? "manual",
            expiresAt: data.expiresAt ? new Date(data.expiresAt) : null,
            updatedAt: new Date(),
          })
          .where(eq(userSubscription.id, existing.id));
      } else {
        await db.insert(userSubscription).values({
          userId: data.userId,
          tier: data.tier,
          source: data.source ?? "manual",
          expiresAt: data.expiresAt ? new Date(data.expiresAt) : null,
        });
      }

      return null;
    },

    // ========================================================================
    // MCP Servers (system scope)
    // ========================================================================

    async listSystemMcpServers() {
      const rows = await db.query.mcpServer.findMany({
        where: eq(mcpServer.scope, "system"),
        orderBy: (s, { asc }) => asc(s.sortOrder),
      });
      return rows;
    },

    async createSystemMcpServer(data: Record<string, unknown>) {
      const [row] = await db
        .insert(mcpServer)
        .values({ ...data, scope: "system" } as typeof mcpServer.$inferInsert)
        .returning();

      return { id: row.id, name: row.name };
    },

    async updateSystemMcpServer(id: string, data: Record<string, unknown>) {
      const existing = await db.query.mcpServer.findFirst({
        where: and(eq(mcpServer.id, id), eq(mcpServer.scope, "system")),
      });
      if (!existing) throw AppError.notFound("System MCP server not found");

      await db
        .update(mcpServer)
        .set({ ...data, updatedAt: new Date() } as Partial<typeof mcpServer.$inferInsert>)
        .where(eq(mcpServer.id, id));

      return null;
    },
  };
}

export type AdminService = ReturnType<typeof createAdminService>;
