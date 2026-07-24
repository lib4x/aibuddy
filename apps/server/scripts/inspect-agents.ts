/** TEMP diagnostic — agents + their active prompt vs instructions column. Read-only. */
import "dotenv/config";

import { asc, eq } from "drizzle-orm";

import { db } from "../src/db";
import { agent, agentPrompt } from "../src/db/schemas";

async function main() {
  const rows = await db.select().from(agent).orderBy(asc(agent.slug));
  console.log("=== agents: instructions column vs active prompt ===");
  for (const a of rows) {
    const prompts = await db.select().from(agentPrompt).where(eq(agentPrompt.agentId, a.id));
    const active = prompts.find((p) => p.id === a.activePromptId);
    console.log({
      slug: a.slug,
      name: a.name,
      instrLen: a.instructions ? a.instructions.length : 0,
      activePromptId: a.activePromptId ? a.activePromptId.slice(0, 8) : null,
      promptVersions: prompts.length,
      activeStatus: active?.status ?? null,
      activeContentLen: active?.content ? active.content.length : 0,
    });
  }
  process.exit(0);
}

void main().catch((e) => {
  console.error(e);
  process.exit(1);
});
