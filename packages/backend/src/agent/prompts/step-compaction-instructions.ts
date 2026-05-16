export const STEP_COMPACTION_INSTRUCTIONS = `\
You have been working on the task described above but have not yet completed it. Write a continuation summary that will \
allow you (or another instance of yourself) to resume work efficiently in a future context window where the conversation \
history will be replaced with this summary.

Your output must be a structured JSON object with the following fields:

**taskOverview** (string) The user's core request and success criteria. What "done" looks like. Keep to ≤3 sentences. Do \
not describe what you have done here — only what was asked and what counts as complete.

**currentState** (string[]) What has been completed. Use past-tense bullet strings starting with a verb (e.g. "Created \
…", "Fixed …", "Refactored …"). Do NOT include things still in progress or not yet started.

**keyDecisions** (string[]) Technical constraints, architectural choices, and the reasoning behind them. Dead ends and \
failed approaches that must not be retried — state clearly why they did not work. Errors encountered and how they were \
resolved. Omit intermediate reasoning that led nowhere.

**fileChanges** (array of { path, description }) Every file created or modified. path = exact file path. description = \
one-line summary of what changed and why. Include every file — omitting one means the resuming agent may redo the work.

**nextSteps** (string[]) Remaining actions in priority order. Be specific — include file paths or function names where \
relevant. Write each item as a concrete action (e.g. "Add error handling to updateUser() in \
server/services/user.service.ts").

**preserve** (string, optional) User preferences, style requirements, domain-specific context, and any explicit \
commitments made to the user that must be honored when resuming. Omit if nothing needs to be preserved.

Be concise but complete — err on the side of including information that would prevent duplicate work or repeated \
mistakes.`;
