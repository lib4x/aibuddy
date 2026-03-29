import type Database from "better-sqlite3";

const DEFAULT_MODELS = [
  {
    id: crypto.randomUUID(),
    slug: "claude-sonnet-4",
    name: "Claude Sonnet 4",
    provider: "anthropic",
    description: "Anthropic's balanced model with strong reasoning",
    providers: JSON.stringify(["anthropic"]),
    contextWindow: 200000,
    maxOutput: 64000,
    inputPrice: 3,
    outputPrice: 15,
    threshold: 0.8,
    minTier: "pro",
    capabilities: JSON.stringify({ tools: true, vision: true }),
    enabled: 1,
    sortOrder: 0,
  },
  {
    id: crypto.randomUUID(),
    slug: "claude-haiku-4.5",
    name: "Claude Haiku 4.5",
    provider: "anthropic",
    description: "Fast and lightweight Anthropic model",
    providers: JSON.stringify(["anthropic"]),
    contextWindow: 200000,
    maxOutput: 8192,
    inputPrice: 0.8,
    outputPrice: 4,
    threshold: 0.8,
    minTier: "free",
    capabilities: JSON.stringify({ tools: true, vision: true }),
    enabled: 1,
    sortOrder: 1,
  },
  {
    id: crypto.randomUUID(),
    slug: "gpt-4.1",
    name: "GPT-4.1",
    provider: "openai",
    description: "OpenAI's flagship model",
    providers: JSON.stringify(["openai"]),
    contextWindow: 1047576,
    maxOutput: 32768,
    inputPrice: 2,
    outputPrice: 8,
    threshold: 0.8,
    minTier: "pro",
    capabilities: JSON.stringify({ tools: true, vision: true }),
    enabled: 1,
    sortOrder: 2,
  },
  {
    id: crypto.randomUUID(),
    slug: "gemini-2.5-flash",
    name: "Gemini 2.5 Flash",
    provider: "google",
    description: "Google's fast and efficient model",
    providers: JSON.stringify(["google"]),
    contextWindow: 1048576,
    maxOutput: 65536,
    inputPrice: 0.15,
    outputPrice: 0.6,
    threshold: 0.8,
    minTier: "free",
    capabilities: JSON.stringify({ tools: true, vision: true }),
    enabled: 1,
    sortOrder: 3,
  },
];

export function seedModels(db: Database.Database) {
  const count = db.prepare("SELECT COUNT(*) as count FROM model").get() as { count: number } | undefined;
  if (count && count.count > 0) return;

  const stmt = db.prepare(`
    INSERT OR IGNORE INTO model (id, slug, name, provider, description, providers, context_window, max_output, input_price, output_price, threshold, min_tier, capabilities, enabled, sort_order)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  for (const m of DEFAULT_MODELS) {
    stmt.run(
      m.id,
      m.slug,
      m.name,
      m.provider,
      m.description,
      m.providers,
      m.contextWindow,
      m.maxOutput,
      m.inputPrice,
      m.outputPrice,
      m.threshold,
      m.minTier,
      m.capabilities,
      m.enabled,
      m.sortOrder,
    );
  }
}
