import assert from "node:assert/strict";
import { test } from "node:test";

import { createChatRepository } from "./chat-repository";

for (const preview of [
  null,
  {
    agentId: "expert",
    spec: { name: "Draft name", instructions: "Draft method", modelId: "draft-model", tools: ["knowledge"] },
  },
]) {
  test(
    preview
      ? "Studio chat members use the immutable preview configuration"
      : "ordinary chat members keep live configuration",
    async () => {
      const live = {
        id: "expert",
        slug: "expert",
        name: "Live",
        instructions: "Live method",
        modelId: "live-model",
        tools: ["team"],
      };
      const db = {
        select: () => ({ from: () => ({ where: async () => (preview ? [preview] : []) }) }),
        query: { chatMember: { findMany: async () => [{ agent: live }, { agent: { ...live, id: "other" } }] } },
      } as unknown as Parameters<typeof createChatRepository>[0];
      const members = await createChatRepository(db).getAgentMembers("conversation");
      assert.equal(members[0].instructions, preview ? "Draft method" : "Live method");
      assert.equal(members[0].modelId, preview ? "draft-model" : "live-model");
      assert.deepEqual(members[0].tools, preview ? ["knowledge"] : ["team"]);
      assert.equal(members[1].instructions, "Live method");
      assert.equal(live.instructions, "Live method");
    },
  );
}
