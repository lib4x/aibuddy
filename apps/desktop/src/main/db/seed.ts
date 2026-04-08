import type Database from "better-sqlite3";

/**
 * Desktop model seed — kept in sync with server's db-seed.ts.
 *
 * Uses INSERT OR REPLACE (upsert by slug) so updated seeds
 * take effect on next restart without needing to delete the DB.
 */

const DEFAULT_MODELS = [
  // ── MiniMax ──
  {
    slug: "minimax-m2.5",
    name: "MiniMax M2.5",
    provider: "minimax",
    providers: ["minimax"],
    contextWindow: 196608,
    maxOutput: 196608,
    inputPrice: 0.2,
    outputPrice: 1.2,
    threshold: 0.9,
    minTier: "lite",
    capabilities: { tools: true },
    sortOrder: 0,
  },
  {
    slug: "minimax-m2.7",
    name: "MiniMax M2.7",
    provider: "minimax",
    providers: ["minimax"],
    contextWindow: 204800,
    maxOutput: 131072,
    inputPrice: 0.3,
    outputPrice: 1.2,
    threshold: 0.8,
    minTier: "pro",
    capabilities: { tools: true },
    sortOrder: 1,
  },

  // ── OpenAI ──
  {
    slug: "gpt-5.4",
    name: "GPT-5.4",
    provider: "openai",
    providers: ["openai"],
    contextWindow: 1050000,
    maxOutput: 128000,
    inputPrice: 2.5,
    outputPrice: 15,
    threshold: 0.8,
    minTier: "pro",
    capabilities: { tools: true },
    sortOrder: 10,
  },
  {
    slug: "gpt-5.4-mini",
    name: "GPT-5.4 Mini",
    provider: "openai",
    providers: ["openai", "azure"],
    contextWindow: 400000,
    maxOutput: 128000,
    inputPrice: 0.75,
    outputPrice: 4.5,
    threshold: 0.8,
    minTier: "lite",
    capabilities: { tools: true, vision: true },
    sortOrder: 11,
  },
  {
    slug: "gpt-5.4-pro",
    name: "GPT-5.4 Pro",
    provider: "openai",
    providers: ["openai"],
    contextWindow: 1050000,
    maxOutput: 128000,
    inputPrice: 30,
    outputPrice: 180,
    threshold: 0.8,
    minTier: "ultra",
    capabilities: { tools: true },
    sortOrder: 12,
  },

  // ── Anthropic ──
  {
    slug: "claude-opus-4.5",
    name: "Claude Opus 4.5",
    provider: "anthropic",
    providers: ["anthropic", "azure", "google", "amazon-bedrock"],
    contextWindow: 200000,
    maxOutput: 64000,
    inputPrice: 5,
    outputPrice: 25,
    threshold: 0.8,
    minTier: "ultra",
    capabilities: { tools: true, vision: true },
    sortOrder: 20,
  },
  {
    slug: "claude-sonnet-4.5",
    name: "Claude Sonnet 4.5",
    provider: "anthropic",
    providers: ["anthropic", "azure", "google", "amazon-bedrock"],
    contextWindow: 1000000,
    maxOutput: 64000,
    inputPrice: 3,
    outputPrice: 15,
    threshold: 0.8,
    minTier: "pro",
    capabilities: { tools: true, vision: true },
    sortOrder: 21,
  },
  {
    slug: "claude-haiku-4.5",
    name: "Claude Haiku 4.5",
    provider: "anthropic",
    providers: ["anthropic", "azure", "google", "amazon-bedrock"],
    contextWindow: 200000,
    maxOutput: 64000,
    inputPrice: 1,
    outputPrice: 5,
    threshold: 0.8,
    minTier: "lite",
    capabilities: { tools: true, vision: true },
    sortOrder: 22,
  },

  // ── xAI ──
  {
    slug: "grok-4.1-fast-non-reasoning",
    name: "Grok 4.1 Fast Non Reasoning",
    provider: "xai",
    providers: ["xai"],
    contextWindow: 2000000,
    maxOutput: 30000,
    inputPrice: 0.2,
    outputPrice: 0.5,
    threshold: 0.85,
    minTier: "lite",
    capabilities: { tools: true },
    sortOrder: 40,
  },
  {
    slug: "grok-4.1-fast-reasoning",
    name: "Grok 4.1 Fast",
    provider: "xai",
    providers: ["xai"],
    contextWindow: 2000000,
    maxOutput: 30000,
    inputPrice: 0.2,
    outputPrice: 0.5,
    threshold: 0.85,
    minTier: "pro",
    capabilities: { tools: true, reasoning: true },
    sortOrder: 41,
  },
];

export function seedModels(db: Database.Database) {
  const upsert = db.prepare(`
    INSERT INTO model (id, slug, name, provider, description, providers, context_window, max_output, input_price, output_price, threshold, min_tier, capabilities, enabled, sort_order)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(slug) DO UPDATE SET
      name = excluded.name,
      provider = excluded.provider,
      providers = excluded.providers,
      context_window = excluded.context_window,
      max_output = excluded.max_output,
      input_price = excluded.input_price,
      output_price = excluded.output_price,
      threshold = excluded.threshold,
      min_tier = excluded.min_tier,
      capabilities = excluded.capabilities,
      sort_order = excluded.sort_order
  `);

  for (const m of DEFAULT_MODELS) {
    upsert.run(
      crypto.randomUUID(),
      m.slug,
      m.name,
      m.provider,
      null, // description
      JSON.stringify(m.providers),
      m.contextWindow,
      m.maxOutput,
      m.inputPrice,
      m.outputPrice,
      m.threshold,
      m.minTier,
      JSON.stringify(m.capabilities),
      1, // enabled
      m.sortOrder,
    );
  }
}
