import assert from "node:assert/strict";
import { test } from "node:test";

import { deriveAdminTaskStatus } from "./admin-task-status";

test("active states take precedence over a previous terminal result", () => {
  assert.equal(
    deriveAdminTaskStatus({ isActive: true, awaitingUserInputAt: null, lastFinishReason: "failed" }),
    "running",
  );
  assert.equal(
    deriveAdminTaskStatus({ isActive: true, awaitingUserInputAt: new Date(), lastFinishReason: "completed" }),
    "awaiting_input",
  );
});

test("usage and task oversight share terminal states and the legacy fallback", () => {
  for (const status of ["completed", "failed", "aborted", "interrupted"] as const) {
    assert.equal(
      deriveAdminTaskStatus({ isActive: false, awaitingUserInputAt: null, lastFinishReason: status }),
      status,
    );
  }
  assert.equal(
    deriveAdminTaskStatus({ isActive: false, awaitingUserInputAt: null, lastFinishReason: null }),
    "completed",
  );
});
