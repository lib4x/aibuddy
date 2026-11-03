import assert from "node:assert/strict";
import { test } from "node:test";

import type { MessageData } from "@aibuddy/common";
import type { AdminCompactionPass, AdminTaskStep } from "@aibuddy/web-admin/contracts/admin.contract";

import { buildExecutionTurns, buildHistoryChanges, buildRecordedStepEvent, buildStepHistory } from "./execution-model";

const message = (id: string, role: MessageData["role"], sequenceNumber: number, parts: unknown[]): MessageData => ({
  id,
  role,
  taskId: "t",
  parts,
  sequenceNumber,
  createdAt: sequenceNumber,
});
const step = (messageId: string | null, stepIndex = 0): AdminTaskStep => ({
  messageId,
  stepIndex,
  model: "model",
  finishReason: "stop",
  inputTokens: 1,
  outputTokens: 1,
  totalTokens: 2,
  reasoningTokens: 0,
  cacheReadTokens: 0,
  cacheCreationTokens: 0,
  predictedTokens: null,
  toolResultTokensEst: null,
  compactionSavedTokens: 0,
  compactedTokens: null,
  reminderFired: false,
  activeToolCount: null,
  toolCallCount: 0,
  toolNames: [],
  durationMs: null,
  startedAt: null,
  createdAt: 1,
});
const pass: AdminCompactionPass = {
  index: 1,
  step: 1,
  messageId: "a",
  stepIndex: 0,
  changedKeys: ["actual-key"],
  beforeTokens: null,
  afterTokens: null,
  trimmed: 1,
  llm: 0,
  dropped: 0,
  foldedGen: null,
};

test("call history excludes its own output, later steps and future user messages", () => {
  const messages = [
    message("u", "user", 1, [{ type: "text", text: "request" }]),
    message("a", "assistant", 2, [
      { type: "step-start" },
      { type: "tool-search", output: "first result" },
      { type: "step-start" },
      { type: "text", text: "future output" },
    ]),
    message("future", "user", 3, [{ type: "text", text: "future request" }]),
  ];
  const turn = buildExecutionTurns(messages, [step("a"), step("a", 1)], [])[0];
  const first = buildStepHistory(messages, turn.events[0]);
  const second = buildStepHistory(messages, turn.events[1]);
  assert.deepEqual(
    first?.map((item) => item.id),
    ["u"],
  );
  assert.deepEqual(
    second?.map((item) => item.id),
    ["u", "a"],
  );
  assert.equal(second?.[1].parts.length, 2);
  assert(!JSON.stringify(second).includes("future"));
  assert.equal(messages[1].parts.length, 4);
  assert.equal(buildStepHistory(messages, buildRecordedStepEvent(step("a"), 0)), null);
});

test("conversation ordering uses persisted message sequence and consecutive user requests remain distinct", () => {
  const turns = buildExecutionTurns(
    [
      message("a", "assistant", 3, [{ type: "text", text: "reply" }]),
      message("u2", "user", 2, [{ type: "text", text: "correction" }]),
      message("u1", "user", 1, [{ type: "text", text: "original" }]),
    ],
    [],
    [],
  );
  assert.deepEqual(
    turns.map((t) => t.request?.id),
    ["u1", "u2"],
  );
  assert.equal(turns[0].events.length, 0);
  assert.equal(turns[1].events[0].text, "reply");
});

test("tool output records never invent timestamps, duration or retry relationships", () => {
  const turns = buildExecutionTurns(
    [
      message("a", "assistant", 1, [
        { type: "tool-browser", state: "output-available", output: { success: false, error: "timeout" } },
        { type: "tool-browser", state: "output-available", output: "page" },
      ]),
    ],
    [],
    [],
  );
  assert.equal(turns[0].events[0].abnormal, true);
  assert.equal(turns[0].events[1].abnormal, false);
  assert.equal(turns[0].events[0].time, undefined);
  assert.equal(turns[0].events[0].step, undefined);
  assert.equal(turns[0].events[1].tool, "browser");
});

test("steps and compression align only when markers and persisted step indices agree", () => {
  const messages = [
    message("a", "assistant", 1, [
      { type: "step-start" },
      { type: "tool-search", state: "input-available", input: { query: "x" } },
    ]),
  ];
  const aligned = buildExecutionTurns(messages, [step("a")], [pass])[0];
  assert.deepEqual(
    aligned.events.map((e) => e.kind),
    ["compression", "step"],
  );
  assert.equal(aligned.events[1].children?.[0].tool, "search");
  assert.equal(aligned.events[0].time, undefined);
  assert.equal(aligned.recordedSteps.length, 0);
  const unmatched = buildExecutionTurns(messages, [step("a", 2)], [pass])[0];
  assert.deepEqual(
    unmatched.events.map((e) => e.kind),
    ["tool"],
  );
  assert.equal(unmatched.recordedSteps.length, 1);
  assert.equal(unmatched.recordedPasses.length, 1);
});

test("legacy steps with no matching message are preserved without assigning a user request", () => {
  const turns = buildExecutionTurns([], [step(null)], []);
  assert.equal(turns.length, 1);
  assert.equal(turns[0].request, undefined);
  assert.equal(turns[0].events.length, 0);
  assert.equal(turns[0].recordedSteps.length, 1);
});

test("legacy step selection identities stay unique even when message IDs and local indices repeat", () => {
  const first = step(null);
  const second = { ...first, startedAt: 22 };
  const a = buildRecordedStepEvent(first, 0);
  const b = buildRecordedStepEvent(second, 1);
  assert.notEqual(a.id, b.id);
  assert.notEqual(a.id, buildRecordedStepEvent(first, 1).id);
  assert.equal(a.id, buildRecordedStepEvent({ ...first }, 0).id);
  assert.equal(b.step, second);
  assert.equal(b.ordinal, 2);
});

test("unattributed steps and compression share one supplementary group", () => {
  const turns = buildExecutionTurns([], [step(null)], [{ ...pass, messageId: null }]);
  assert.equal(turns.length, 1);
  assert.equal(turns[0].recordedSteps.length, 1);
  assert.equal(turns[0].recordedPasses.length, 1);
});

test("multiple tools returned by one model step stay in one group without inferring concurrency", () => {
  const messages = [
    message("a", "assistant", 1, [
      { type: "step-start" },
      ...["search", "browser", "read_file"].map((name) => ({
        type: "tool-" + name,
        state: "output-available",
        output: "recorded",
      })),
      { type: "step-start" },
      { type: "tool-write_file", state: "output-available", output: "recorded" },
    ]),
  ];
  const turn = buildExecutionTurns(messages, [step("a"), step("a", 1)], [])[0];
  assert.equal(turn.events.length, 2);
  assert.deepEqual(
    turn.events[0].children?.map((e) => e.tool),
    ["search", "browser", "read_file"],
  );
  assert.deepEqual(
    turn.events[1].children?.map((e) => e.tool),
    ["write_file"],
  );
  assert(turn.events[0].children?.every((e) => e.time === undefined));
});

test("turn-local step numbers reset and content belongs to the producing model call", () => {
  const messages = [
    message("u1", "user", 1, [{ type: "text", text: "first request" }]),
    message("a1", "assistant", 2, [
      { type: "step-start" },
      { type: "reasoning", text: "recorded reasoning" },
      { type: "text", text: "first response" },
      { type: "tool-search", state: "output-available", output: "result" },
      { type: "step-start" },
      { type: "text", text: "final response" },
    ]),
    message("u2", "user", 3, [{ type: "text", text: "second request" }]),
    message("a2", "assistant", 4, [{ type: "step-start" }, { type: "text", text: "second response" }]),
  ];
  const turns = buildExecutionTurns(messages, [step("a1"), step("a1", 1), step("a2")], []);
  assert.deepEqual(
    turns.map((t) => t.index),
    [1, 2],
  );
  assert.deepEqual(
    turns[0].events.map((e) => e.stepNumber),
    [1, 2],
  );
  assert.equal(turns[1].events[0].stepNumber, 1);
  assert.equal(turns[1].events[0].turnIndex, 2);
  assert.deepEqual(
    turns[0].events[0].children?.map((e) => e.kind),
    ["reasoning", "text", "tool"],
  );
  assert.equal(turns[0].events[1].children?.[0].text, "final response");
  assert(turns[0].events[0].children?.every((e) => e.turnIndex === 1 && e.stepNumber === 1));
});

test("multiple assistant messages in the same turn share one step sequence", () => {
  const records = [step("a1"), step("a2")];
  const turns = buildExecutionTurns(
    [
      message("u", "user", 1, []),
      message("a1", "assistant", 2, [{ type: "step-start" }]),
      message("a2", "assistant", 3, [{ type: "step-start" }]),
    ],
    records,
    [],
  );
  assert.deepEqual(
    turns[0].events.map((e) => e.stepNumber),
    [1, 2],
  );
});

test("orphan assistant records do not consume user turn numbers", () => {
  const turns = buildExecutionTurns(
    [
      message("orphan", "assistant", 1, [{ type: "text", text: "unlinked" }]),
      message("u", "user", 2, [{ type: "text", text: "request" }]),
    ],
    [],
    [],
  );
  assert.equal(turns[0].index, 0);
  assert.equal(turns[1].index, 1);
});

test("resumed assistant calls align by unique start times and matching tool blocks", () => {
  const records = [
    { ...step("a", 0), startedAt: 10, toolNames: ["search"] },
    { ...step("a", 1), startedAt: 20, toolNames: ["read_url"] },
    { ...step("a", 0), startedAt: 30, toolNames: [] },
  ];
  const messages = [
    message("a", "assistant", 1, [
      { type: "step-start" },
      { type: "tool-search", output: "search result" },
      { type: "step-start" },
      { type: "tool-read_url", output: "page" },
      { type: "step-start" },
      { type: "text", text: "final" },
    ]),
  ];
  const turn = buildExecutionTurns(messages, [records[2], records[0], records[1]], [pass])[0];
  assert.deepEqual(
    turn.events.map((event) => event.step?.startedAt),
    [10, 20, 30],
  );
  assert.equal(turn.recordedSteps.length, 0);
  assert.equal(turn.recordedPasses.length, 1, "a repeated local step index cannot locate a compression pass");
  assert.equal(turn.events[2].children?.[0].text, "final");
  assert.equal(buildStepHistory(messages, turn.events[2])?.[0].parts.length, 4);
  const wrongTools = records.map((record, i) => (i === 1 ? { ...record, toolNames: ["different_tool"] } : record));
  assert.equal(buildExecutionTurns(messages, wrongTools, [])[0].recordedSteps.length, 3);
  const sameTime = records.map((record) => ({ ...record, startedAt: 10 }));
  assert.equal(buildExecutionTurns(messages, sameTime, [])[0].recordedSteps.length, 3);
});

test("history changes retain newly returned tools and user requests without replaying old parts", () => {
  const previous = [
    message("u", "user", 1, [{ type: "text", text: "original" }]),
    message("a", "assistant", 2, [{ type: "step-start" }, { type: "text", text: "old" }]),
  ];
  const history = [
    previous[0],
    {
      ...previous[1],
      parts: [...previous[1].parts, { type: "tool-read_url", output: "new result" }, { type: "step-start" }],
    },
    message("u2", "user", 3, [{ type: "text", text: "new requirement" }]),
  ];
  const changes = buildHistoryChanges(history, previous);
  assert.deepEqual(
    changes.map((item) => item.id),
    ["a", "u2"],
  );
  assert.deepEqual(changes[0].parts, [{ type: "tool-read_url", output: "new result" }]);
  assert.equal(previous[1].parts.length, 2);
});
