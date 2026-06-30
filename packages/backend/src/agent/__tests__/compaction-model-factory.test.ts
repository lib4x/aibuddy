/**
 * createCompactionModelFactory — the seam where platform vs BYOK dissolves.
 *
 * Invariants (no feature flag — the decision is whether `userKeys` is provided):
 *   1. no userKeys (platform) → gateway (no key).
 *   2. userKeys + matching provider → routed through that key (BYOK).
 *   3. userKeys + no matching provider → gateway (no key).
 */

import { describe, expect, it, vi } from "vitest";

import type { ProviderKey } from "../model";
import { createCompactionModelFactory } from "../model";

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
const userKeys = { anthropic: anthropicKey };

describe("createCompactionModelFactory", () => {
  it("no userKeys → gateway (no key)", () => {
    const { make, calls } = spyMake();
    const factory = createCompactionModelFactory({ createModel: make });
    factory("anthropic/claude-haiku-4.5");
    expect(calls).toEqual([{ id: "anthropic/claude-haiku-4.5", key: undefined }]);
  });

  it("userKeys + matching provider → routed through the user key", () => {
    const { make, calls } = spyMake();
    const factory = createCompactionModelFactory({ userKeys, createModel: make });
    factory("anthropic/claude-haiku-4.5");
    expect(calls).toEqual([{ id: "anthropic/claude-haiku-4.5", key: anthropicKey }]);
  });

  it("userKeys + no matching provider → gateway (no key)", () => {
    const { make, calls } = spyMake();
    // user only has an anthropic key; the model is an xai model
    const factory = createCompactionModelFactory({ userKeys, createModel: make });
    factory("xai/grok-4.3");
    expect(calls).toEqual([{ id: "xai/grok-4.3", key: undefined }]);
  });
});
