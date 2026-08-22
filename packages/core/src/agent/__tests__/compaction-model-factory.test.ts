/**
 * createCompactionModelFactory — the seam where platform vs BYOK dissolves.
 *
 * Invariants (no feature flag — the decision is whether `providerKeys` is provided):
 *   1. no providerKeys (platform) → gateway (no key).
 *   2. providerKeys + matching provider → routed through that key (BYOK).
 *   3. providerKeys + no matching provider → gateway (no key).
 */

import { describe, expect, it, vi } from "vitest";

import type { ProviderKey } from "@aibuddy/ai";
import { createCompactionModelFactory } from "@aibuddy/ai";

/** Spy `createModel` capturing (id, key) per call; returns a sentinel. */
function spyMake() {
  const calls: { id: string; key?: ProviderKey }[] = [];
  const make = vi.fn((id: string, key?: ProviderKey) => {
    calls.push({ id, key });
    return `model:${id}` as never;
  });
  return { make, calls };
}

const anthropicKey: ProviderKey = { apiKey: "sk-ant-user" };
const providerKeys = { anthropic: anthropicKey };

describe("createCompactionModelFactory", () => {
  it("no providerKeys → gateway (no key)", () => {
    const { make, calls } = spyMake();
    const factory = createCompactionModelFactory({ createModel: make });
    factory("anthropic/claude-haiku-4.5");
    expect(calls).toEqual([{ id: "anthropic/claude-haiku-4.5", key: undefined }]);
  });

  it("providerKeys + matching provider → routed through the user key", () => {
    const { make, calls } = spyMake();
    const factory = createCompactionModelFactory({ providerKeys, createModel: make });
    factory("anthropic/claude-haiku-4.5");
    expect(calls).toEqual([{ id: "anthropic/claude-haiku-4.5", key: anthropicKey }]);
  });

  it("providerKeys + no matching provider → gateway (no key)", () => {
    const { make, calls } = spyMake();
    // user only has an anthropic key; the model is an xai model
    const factory = createCompactionModelFactory({ providerKeys, createModel: make });
    factory("xai/grok-4.3");
    expect(calls).toEqual([{ id: "xai/grok-4.3", key: undefined }]);
  });
});
