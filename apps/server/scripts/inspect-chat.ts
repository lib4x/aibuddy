/**
 * TEMP diagnostic — dump a conversation's chat_message rows, agent members,
 * and any hosted team. Read-only. Usage: tsx scripts/inspect-chat.ts <convId>
 */
import "dotenv/config";

import { asc, eq } from "drizzle-orm";

import { db } from "../src/db";
import { agent, chatConversation, chatMember, chatMessage, team, teamMember } from "../src/db/schemas";

const convId = process.argv[2];

async function main() {
  if (!convId) {
    console.error("usage: tsx scripts/inspect-chat.ts <convId>");
    process.exit(1);
  }

  const [conv] = await db.select().from(chatConversation).where(eq(chatConversation.id, convId)).limit(1);
  console.log("=== conversation ===");
  console.log(
    conv
      ? {
          id: conv.id,
          type: conv.type,
          slug: conv.slug,
          defaultAgentId: conv.defaultAgentId,
          nudgeAgentId: conv.nudgeAgentId,
        }
      : "NOT FOUND",
  );

  console.log("\n=== agent members (slug resolution source) ===");
  const members = await db
    .select({ agentId: chatMember.agentId, type: chatMember.memberType, slug: agent.slug, name: agent.name })
    .from(chatMember)
    .leftJoin(agent, eq(chatMember.agentId, agent.id))
    .where(eq(chatMember.conversationId, convId));
  console.log(members.filter((m) => m.type === "agent"));

  console.log("\n=== chat_message rows (chronological) ===");
  const msgs = await db
    .select()
    .from(chatMessage)
    .where(eq(chatMessage.conversationId, convId))
    .orderBy(asc(chatMessage.createdAt));
  for (const m of msgs) {
    const parts = (m.parts as Array<{ type?: string; text?: string }>) ?? [];
    const types = parts.map((p) => p?.type).join(",");
    const textLen = parts.filter((p) => p?.type === "text").reduce((s, p) => s + (p.text?.length ?? 0), 0);
    console.log({
      id: m.id.slice(0, 8),
      sender: m.senderType,
      senderId: m.senderId ? m.senderId.slice(0, 8) : null,
      status: m.status,
      nParts: parts.length,
      types: types.slice(0, 100),
      textLen,
      at: m.createdAt.toISOString().slice(11, 19),
    });
  }

  console.log("\n=== team(s) by taskId=convId ===");
  const teams = await db.select().from(team).where(eq(team.taskId, convId)).orderBy(asc(team.createdAt));
  if (teams.length === 0) console.log("NO TEAM for this conversation");
  for (const t of teams) {
    console.log({
      id: t.id.slice(0, 8),
      name: t.name,
      status: t.status,
      coordinatorAgentId: t.coordinatorAgentId?.slice(0, 8),
    });
    const tmembers = await db.select().from(teamMember).where(eq(teamMember.teamId, t.id));
    console.log(
      "  members:",
      tmembers.map((tm) => ({ name: tm.name, agentType: tm.agentType, role: tm.role, status: tm.status })),
    );
  }

  process.exit(0);
}

void main().catch((e) => {
  console.error(e);
  process.exit(1);
});
