import { SUPPORTED_PROVIDERS } from "@aibuddy/common";
import type { ApiKeyValidator } from "@aibuddy/backend";

export function createDesktopApiKeyValidator(): ApiKeyValidator {
  return async (input) => {
    try {
      if (input.provider === "ai-gateway") {
        const valid = input.apiKey.startsWith("vck_") && input.apiKey.length > 20;
        return valid ? { valid: true } : { valid: false, error: "AI Gateway keys start with vck_" };
      }

      const meta = SUPPORTED_PROVIDERS.find((p) => p.id === input.provider);

      if (meta?.compatMode === "native") {
        switch (input.provider) {
          case "anthropic": {
            const res = await fetch("https://api.anthropic.com/v1/models", {
              headers: { "x-api-key": input.apiKey, "anthropic-version": "2023-06-01" },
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
              headers: { Authorization: `Bearer ${input.apiKey}` },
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
              headers: { Authorization: `Bearer ${input.apiKey}` },
            });
            if (res.ok) return { valid: true };
            return { valid: false, error: `HTTP ${res.status}` };
          }
          default:
            return { valid: input.apiKey.length >= 10, error: input.apiKey.length < 10 ? "Key too short" : undefined };
        }
      }

      if (meta?.compatMode === "openai-compatible") {
        const base = input.baseUrl ?? meta.defaultBaseUrl ?? "";
        if (!base) return { valid: false, error: "Base URL required for OpenAI-compatible providers" };
        const res = await fetch(`${base.replace(/\/$/, "")}/models`, {
          headers: { Authorization: `Bearer ${input.apiKey}` },
        });
        if (res.ok) return { valid: true };
        return { valid: false, error: `HTTP ${res.status}` };
      }

      return { valid: input.apiKey.length >= 10, error: input.apiKey.length < 10 ? "Key too short" : undefined };
    } catch (err) {
      return { valid: false, error: err instanceof Error ? err.message : "Network error" };
    }
  };
}
