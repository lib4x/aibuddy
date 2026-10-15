const { test } = require("node:test");
const assert = require("node:assert/strict");
const {
  composeInstructions,
  parseInstructions,
  hasWorkingInstructions,
} = require("../src/pages/admin/studio/instruction-sections.ts");

test("structured instructions preserve multiline content and empty optional sections", () => {
  const sections = {
    objective: "Review requirements",
    input: "",
    process: "1. Clarify\n2. Check sources\n\n### Evidence\nKeep citations.",
    output: "Summary\nRisks",
    boundaries: "Do not invent facts.\n",
  };
  assert.deepEqual(parseInstructions(composeInstructions(sections)), sections);
  assert.equal(hasWorkingInstructions(composeInstructions(sections)), true);
});

test("headings alone cannot make an expert ready to publish", () => {
  const empty = parseInstructions("");
  assert.equal(hasWorkingInstructions(composeInstructions(empty)), false);
  assert.equal(hasWorkingInstructions(composeInstructions({ ...empty, objective: "Review" })), false);
});

test("legacy and custom instructions stay in the full-text editor", () => {
  assert.equal(parseInstructions("## Custom method\nKeep this exactly."), null);
  assert.equal(hasWorkingInstructions("## Custom method\nKeep this exactly."), true);
  assert.equal(hasWorkingInstructions("   \n"), false);
});
