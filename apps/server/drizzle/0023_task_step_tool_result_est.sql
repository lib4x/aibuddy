-- task_step_info: surface the tool-execution-result token estimate. This is the char
-- estimate (`estimateTokens(step.toolResults)`) of a step's tool outputs — the ONLY estimated
-- component of predicted_input_tokens (the anchor half is measured). It feeds the next step's
-- prediction as the increment, and is stored here so admin can see per-step tool-output size
-- and locate where prediction error comes from. Raw measurement; not derivable at read time
-- (the tool results themselves aren't kept on this row).

ALTER TABLE "task_step_info" ADD COLUMN "tool_result_tokens_est" integer;
