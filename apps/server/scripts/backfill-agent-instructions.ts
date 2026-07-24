/**
 * One-off backfill — copy each agent's ACTIVE prompt content into the
 * `agent.instructions` column (the field execution reads). Fixes agents whose
 * prompt was activated before activateOnAgent synced the column. Idempotent.
 */
import "dotenv/config";

import { eq, isNotNull } from "drizzle-orm";

import { db } from "../src/db";
import { agent, agentPrompt } from "../src/db/schemas";

async function main() {
  const agents = await db.select().from(agent).where(isNotNull(agent.activePromptId));
  let synced = 0;
  for (const a of agents) {
    if (!a.activePromptId) continue;
    const [p] = await db
      .select({ content: agentPrompt.content })
      .from(agentPrompt)
      .where(eq(agentPrompt.id, a.activePromptId))
      .limit(1);
    if (!p) continue;
    await db.update(agent).set({ instructions: p.content, updatedAt: new Date() }).where(eq(agent.id, a.id));
    synced++;
    console.log(`synced ${a.slug} (${p.content.length} chars)`);
  }
  console.log(`done — ${synced} agents`);
  process.exit(0);
}

void main().catch((e) => {
  console.error(e);
  process.exit(1);
});
