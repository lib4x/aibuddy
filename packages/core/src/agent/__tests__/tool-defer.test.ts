import { tool, type ToolSet } from "ai";
import { describe, expect, it } from "vitest";
import { z } from "zod";

import { applyNativeDeferral, resolveDeferralStrategy, type NativeDeferral } from "../tool-defer";

const key = (apiKey = "sk-test", baseUrl?: string) => ({ apiKey, baseUrl });

function mkTools(names: string[]): ToolSet {
  return Object.fromEntries(
    names.map((n) => [n, tool({ description: n, inputSchema: z.object({}), execute: async () => ({}) })]),
  );
}

/** Read a tool's providerOptions.<provider> bag. */
function providerBag(t: ToolSet[string], provider: string): Record<string, unknown> | undefined {
  return (t as { providerOptions?: Record<string, Record<string, unknown>> }).providerOptions?.[provider];
}

describe("resolveDeferralStrategy", () => {
  it("genuine Anthropic (platform + BYOK) → anthropic", () => {
    expect(resolveDeferralStrategy("claude-opus-4-6")).toBe("anthropic");
    expect(resolveDeferralStrategy("anthropic/claude-sonnet-4-6", key())).toBe("anthropic");
  });

  it("Anthropic Haiku → activeTools (no tool_reference support)", () => {
    expect(resolveDeferralStrategy("claude-haiku-4-5")).toBe("activeTools");
  });

  it("DeepSeek /anthropic compat shim → activeTools (regression: must NOT be native anthropic)", () => {
    expect(resolveDeferralStrategy("deepseek-chat", key("k", "https://api.deepseek.com/anthropic"))).toBe(
      "activeTools",
    );
  });

  it("genuine OpenAI BYOK → openai (no baseUrl or api.openai.com)", () => {
    expect(resolveDeferralStrategy("gpt-5-mini", key())).toBe("openai");
    expect(resolveDeferralStrategy("openai/gpt-5.6", key("k", "https://api.openai.com/v1"))).toBe("openai");
  });

  it("third-party OpenAI-compatible endpoint → activeTools", () => {
    expect(resolveDeferralStrategy("gpt-5-mini", key("k", "https://api.moonshot.cn/v1"))).toBe("activeTools");
  });

  it("platform OpenAI (no key) → activeTools (gateway surface unconfirmed)", () => {
    expect(resolveDeferralStrategy("gpt-5-mini")).toBe("activeTools");
    expect(resolveDeferralStrategy("openai/gpt-4o")).toBe("activeTools");
  });

  it("other providers → activeTools", () => {
    expect(resolveDeferralStrategy("gemini-2.5-pro", key())).toBe("activeTools");
    expect(resolveDeferralStrategy("grok-4", key())).toBe("activeTools");
  });
});

describe("applyNativeDeferral", () => {
  it("marks only deferred tools with deferLoading and injects the provider search tool", () => {
    const tools = mkTools(["srv_a", "srv_b", "core_x"]);
    const deferral: NativeDeferral = { strategy: "anthropic", deferredNames: new Set(["srv_a", "srv_b"]) };
    const out = applyNativeDeferral(tools, deferral);

    expect(providerBag(out["srv_a"], "anthropic")?.deferLoading).toBe(true);
    expect(providerBag(out["srv_b"], "anthropic")?.deferLoading).toBe(true);
    // Non-deferred tool untouched.
    expect((out["core_x"] as { providerOptions?: unknown }).providerOptions).toBeUndefined();
    // Native tool-search injected under the tool_search key.
    expect(out["tool_search"]).toBeDefined();
  });

  it("openai strategy marks under providerOptions.openai (not anthropic)", () => {
    const tools = mkTools(["srv_a", "core_x"]);
    const out = applyNativeDeferral(tools, { strategy: "openai", deferredNames: new Set(["srv_a"]) });

    expect(providerBag(out["srv_a"], "openai")?.deferLoading).toBe(true);
    expect(providerBag(out["srv_a"], "anthropic")).toBeUndefined();
    expect(out["tool_search"]).toBeDefined();
  });
});
