-- Add a nullable 👍/👎 feedback column to task_message. Written post-hoc by the
-- operator from the chat-stream message footer. `up` / `down` / NULL (unrated).
-- Queryable for response-quality metrics. Legacy rows default to NULL (unrated).

ALTER TABLE "task_message" ADD COLUMN IF NOT EXISTS "feedback" varchar(8);
