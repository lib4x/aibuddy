import { eq } from "drizzle-orm";
import { ipcMain, safeStorage } from "electron";

import type { ApiKeyInfo, ApiKeyInput } from "@zapvol/common";
import { SUPPORTED_PROVIDERS } from "@zapvol/common";

import type { DesktopDatabase } from "../db";
import { apiKey as apiKeyTable } from "../db/schema";

// ============================================================================
// Encryption helpers
// ============================================================================

function encryptKey(raw: string): string {
  return safeStorage.encryptString(raw).toString("base64");
}

function decryptKey(encrypted: string): string {
  return safeStorage.decryptString(Buffer.from(encrypted, "base64"));
}

function maskKey(raw: string): string {
  if (raw.length <= 8) return "••••••••";
  return `${raw.slice(0, 4)}••••${raw.slice(-4)}`;
}

// ============================================================================
// Provider validation
// ============================================================================

async function validateProviderKey(
  provider: string,
  apiKey: string,
  baseUrl?: string,
): Promise<{ valid: boolean; error?: string }> {
  try {
    // ai-gateway: just check format
    if (provider === "ai-gateway") {
      const valid = apiKey.startsWith("vck_") && apiKey.length > 20;
      return valid ? { valid: true } : { valid: false, error: "AI Gateway keys start with vck_" };
    }

    const meta = SUPPORTED_PROVIDERS.find((p) => p.id === provider);

    if (meta?.compatMode === "native") {
      switch (provider) {
        case "anthropic": {
          const res = await fetch("https://api.anthropic.com/v1/models", {
            headers: { "x-api-key": apiKey, "anthropic-version": "2023-06-01" },
          });
          if (res.ok) return { valid: true };
          const body = await res.json().catch(() => ({}));
          return {
            valid: false,
            error: (body as { error?: { message?: string } }).error?.message ?? `HTTP ${res.status}`,
          };
        }
        case "openai": {
          const res = await fetch("https://api.openai.com/v1/models", {
            headers: { Authorization: `Bearer ${apiKey}` },
          });
          if (res.ok) return { valid: true };
          const body = await res.json().catch(() => ({}));
          return {
            valid: false,
            error: (body as { error?: { message?: string } }).error?.message ?? `HTTP ${res.status}`,
          };
        }
        case "xai": {
          const res = await fetch("https://api.x.ai/v1/models", {
            headers: { Authorization: `Bearer ${apiKey}` },
          });
          if (res.ok) return { valid: true };
          return { valid: false, error: `HTTP ${res.status}` };
        }
        default:
          return { valid: apiKey.length >= 10, error: apiKey.length < 10 ? "Key too short" : undefined };
      }
    }

    if (meta?.compatMode === "openai-compatible") {
      const base = baseUrl ?? meta.defaultBaseUrl ?? "";
      if (!base) return { valid: false, error: "Base URL required for OpenAI-compatible providers" };
      const res = await fetch(`${base.replace(/\/$/, "")}/models`, {
        headers: { Authorization: `Bearer ${apiKey}` },
      });
      if (res.ok) return { valid: true };
      return { valid: false, error: `HTTP ${res.status}` };
    }

    return { valid: apiKey.length >= 10, error: apiKey.length < 10 ? "Key too short" : undefined };
  } catch (err) {
    return { valid: false, error: err instanceof Error ? err.message : "Network error" };
  }
}

// ============================================================================
// IPC handlers
// ============================================================================

export function registerApiKeyHandlers(db: DesktopDatabase) {
  ipcMain.handle("apiKey:list", async (): Promise<ApiKeyInfo[]> => {
    const rows = db.select().from(apiKeyTable).all();
    return rows.map((r) => ({
      id: r.id,
      provider: r.provider,
      maskedKey: maskKey(decryptKey(r.encryptedKey)),
      baseUrl: r.baseUrl ?? undefined,
      enabled: r.enabled === 1,
      createdAt: r.createdAt,
    }));
  });

  ipcMain.handle("apiKey:add", async (_event, input: ApiKeyInput): Promise<ApiKeyInfo> => {
    const now = Date.now();
    const id = crypto.randomUUID();
    const encrypted = encryptKey(input.apiKey);

    // Upsert by provider
    const existing = db
      .select({ id: apiKeyTable.id })
      .from(apiKeyTable)
      .where(eq(apiKeyTable.provider, input.provider))
      .get();

    if (existing) {
      db.update(apiKeyTable)
        .set({
          encryptedKey: encrypted,
          baseUrl: input.baseUrl ?? null,
          enabled: 1,
          updatedAt: now,
        })
        .where(eq(apiKeyTable.provider, input.provider))
        .run();

      const row = db.select().from(apiKeyTable).where(eq(apiKeyTable.provider, input.provider)).get()!;
      return {
        id: row.id,
        provider: row.provider,
        maskedKey: maskKey(input.apiKey),
        baseUrl: row.baseUrl ?? undefined,
        enabled: true,
        createdAt: row.createdAt,
      };
    }

    db.insert(apiKeyTable)
      .values({
        id,
        provider: input.provider,
        encryptedKey: encrypted,
        baseUrl: input.baseUrl ?? null,
        enabled: 1,
        createdAt: now,
        updatedAt: now,
      })
      .run();

    return {
      id,
      provider: input.provider,
      maskedKey: maskKey(input.apiKey),
      baseUrl: input.baseUrl,
      enabled: true,
      createdAt: now,
    };
  });

  ipcMain.handle(
    "apiKey:update",
    async (
      _event,
      provider: string,
      data: { enabled?: boolean; baseUrl?: string | null },
    ): Promise<ApiKeyInfo | null> => {
      const now = Date.now();
      const updates: Record<string, unknown> = { updatedAt: now };
      if (data.enabled !== undefined) updates.enabled = data.enabled ? 1 : 0;
      if (data.baseUrl !== undefined) updates.baseUrl = data.baseUrl;

      db.update(apiKeyTable)
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        .set(updates as any)
        .where(eq(apiKeyTable.provider, provider))
        .run();

      const row = db.select().from(apiKeyTable).where(eq(apiKeyTable.provider, provider)).get();
      if (!row) return null;
      return {
        id: row.id,
        provider: row.provider,
        maskedKey: maskKey(decryptKey(row.encryptedKey)),
        baseUrl: row.baseUrl ?? undefined,
        enabled: row.enabled === 1,
        createdAt: row.createdAt,
      };
    },
  );

  ipcMain.handle("apiKey:remove", async (_event, provider: string): Promise<void> => {
    db.delete(apiKeyTable).where(eq(apiKeyTable.provider, provider)).run();
  });

  ipcMain.handle("apiKey:validate", async (_event, input: ApiKeyInput): Promise<{ valid: boolean; error?: string }> => {
    return validateProviderKey(input.provider, input.apiKey, input.baseUrl);
  });
}

// ============================================================================
// Helper: load all enabled keys (used by agent-handler)
// ============================================================================

export function loadProviderKeys(db: DesktopDatabase): Record<string, { apiKey: string; baseUrl?: string }> {
  const rows = db.select().from(apiKeyTable).where(eq(apiKeyTable.enabled, 1)).all();
  const result: Record<string, { apiKey: string; baseUrl?: string }> = {};
  for (const row of rows) {
    try {
      result[row.provider] = {
        apiKey: decryptKey(row.encryptedKey),
        baseUrl: row.baseUrl ?? undefined,
      };
    } catch {
      // Skip keys that fail to decrypt (e.g. moved between machines)
    }
  }
  return result;
}
