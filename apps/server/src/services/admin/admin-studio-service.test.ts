import assert from "node:assert/strict";
import { test } from "node:test";

import type { AgentDetail, ChatMessageItem, StudioSpec } from "@aibuddy/common";

import type { StudioRecord, StudioRepository } from "../../repositories/studio-repository";
import { createAdminStudioService } from "./admin-studio-service";

function setup(active = true) {
  const spec: StudioSpec = {
    name: "Reviewer",
    slug: "reviewer",
    persona: "",
    description: "Review requirements",
    avatar: null,
    category: "general",
    highlights: [],
    instructions: "Identify omissions and explain your reasoning.",
    modelId: null,
    tools: null,
  };
  let live = { ...spec, id: "expert", isActive: active } as AgentDetail;
  let stored: StudioRecord | null = null;
  let messages: ChatMessageItem[] = [];
  let conflict = false;
  const snapshots: StudioSpec[] = [];
  const removed: string[] = [];
  const repo: StudioRepository = {
    get: async () => (stored ? structuredClone(stored) : null),
    initialize: async (agentId, draft) => {
      stored ??= { agentId, draft, revision: 0, cases: [], runs: [], versions: [] };
    },
    save: async (record, publish) => {
      if (conflict || stored?.revision !== record.revision) return false;
      stored = structuredClone({ ...record, revision: record.revision + 1 });
      if (publish) live = { ...live, ...structuredClone(publish), isActive: true };
      return true;
    },
    addPreview: async (_conversationId, _agentId, snapshot) => {
      snapshots.push(structuredClone(snapshot));
    },
  };
  const agents = { get: async () => structuredClone(live) };
  const chats = {
    create: async () => "conversation",
    remove: async (_user: string, id: string) => {
      removed.push(id);
    },
    getMessages: async () => messages,
  };
  return {
    service: createAdminStudioService(repo, agents, chats),
    snapshots,
    removed,
    live: () => live,
    setMessages: (next: ChatMessageItem[]) => {
      messages = next;
    },
    setConflict: () => {
      conflict = true;
    },
  };
}
const caseData = {
  id: "case",
  title: "Missing details",
  input: "Review this requirement",
  expected: "Ask for the requirement",
};
function message(
  senderType: "user" | "agent",
  text: string,
  status: "completed" | "streaming" = "completed",
): ChatMessageItem {
  return {
    id: senderType,
    conversationId: "conversation",
    senderType,
    senderId: senderType === "agent" ? "expert" : "admin",
    parts: [{ type: "text", text }],
    status,
    isDeleted: false,
    createdAt: new Date().toISOString(),
  };
}
test("draft edits and preview snapshots never modify live configuration", async () => {
  const ctx = setup();
  const original = await ctx.service.get("expert");
  const edited = await ctx.service.save("expert", {
    revision: 0,
    draft: { ...original.draft, name: "New name" },
    cases: [],
  });
  await ctx.service.preview("admin", "expert", { revision: edited.revision });
  assert.equal(ctx.live().name, "Reviewer");
  assert.equal(ctx.snapshots[0].name, "New name");
  await ctx.service.save("expert", {
    revision: edited.revision,
    draft: { ...edited.draft, name: "Later name" },
    cases: [],
  });
  assert.equal(ctx.snapshots[0].name, "New name");
});
test("publish preserves full previous live and new draft versions and enables an inactive expert", async () => {
  for (const active of [true, false]) {
    const ctx = setup(active);
    const original = await ctx.service.get("expert");
    const edited = await ctx.service.save("expert", {
      revision: 0,
      draft: { ...original.draft, name: "Published", highlights: ["Evidence"] },
      cases: [],
    });
    const result = await ctx.service.publish("admin", "expert", { revision: edited.revision, note: "Improved review" });
    assert.equal(result.isActive, true);
    assert.equal(ctx.live().name, "Published");
    assert.equal(result.versions.length, active ? 2 : 1);
    assert.deepEqual(result.versions.at(-1)?.spec.highlights, ["Evidence"]);
    if (active) assert.equal(result.versions[0].spec.name, "Reviewer");
  }
});
test("stale revisions cannot overwrite another editor", async () => {
  const ctx = setup();
  const original = await ctx.service.get("expert");
  await ctx.service.save("expert", { revision: 0, draft: original.draft, cases: [] });
  await assert.rejects(
    ctx.service.save("expert", { revision: 0, draft: { ...original.draft, name: "Stale" }, cases: [] }),
    /edited elsewhere/,
  );
  assert.equal((await ctx.service.get("expert")).draft.name, "Reviewer");
});
test("manual verification requires the actual case and a complete expert reply; changes invalidate it", async () => {
  const ctx = setup();
  const original = await ctx.service.get("expert");
  const saved = await ctx.service.save("expert", { revision: 0, draft: original.draft, cases: [caseData] });
  const preview = await ctx.service.preview("admin", "expert", { revision: saved.revision, caseId: caseData.id });
  const input = {
    revision: preview.document.revision,
    conversationId: preview.conversationId,
    verdict: "pass" as const,
  };
  await assert.rejects(ctx.service.review("admin", "expert", input), /completed expert reply/);
  ctx.setMessages([message("user", "A different task"), message("agent", "Done")]);
  await assert.rejects(ctx.service.review("admin", "expert", input), /completed expert reply/);
  ctx.setMessages([message("user", caseData.input), message("agent", "Thinking", "streaming")]);
  await assert.rejects(ctx.service.review("admin", "expert", input), /completed expert reply/);
  ctx.setMessages([message("user", caseData.input), message("agent", "Please share the requirement")]);
  const reviewed = await ctx.service.review("admin", "expert", input);
  assert.equal(reviewed.runs[0].verdict, "pass");
  const changed = await ctx.service.save("expert", {
    revision: reviewed.revision,
    draft: { ...reviewed.draft, instructions: "A new method" },
    cases: [caseData],
  });
  assert.notEqual(changed.fingerprint, changed.runs[0].fingerprint);
  await assert.rejects(ctx.service.review("admin", "expert", { ...input, revision: changed.revision }), /changed/);
});
test("a conflicting run creation cleans up its conversation", async () => {
  const ctx = setup();
  const original = await ctx.service.get("expert");
  const saved = await ctx.service.save("expert", { revision: 0, draft: original.draft, cases: [caseData] });
  ctx.setConflict();
  await assert.rejects(
    ctx.service.preview("admin", "expert", { revision: saved.revision, caseId: caseData.id }),
    /edited elsewhere/,
  );
  assert.deepEqual(ctx.removed, ["conversation"]);
});

test("an empty instruction outline cannot be published", async () => {
  const ctx = setup();
  const original = await ctx.service.get("expert");
  const saved = await ctx.service.save("expert", {
    revision: 0,
    draft: { ...original.draft, instructions: "## Objective\n\n## Working method\n" },
    cases: [],
  });
  await assert.rejects(
    ctx.service.publish("admin", "expert", { revision: saved.revision, note: "" }),
    /working method/,
  );
});
