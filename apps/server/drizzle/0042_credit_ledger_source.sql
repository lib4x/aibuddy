-- Credit ledger source —— 消耗归属。schema.ts 权威;dev DB 用
-- `pnpm --filter @aibuddy/server db:push` 同步。给账单页"消耗构成"用:
-- 扣费点写入来源(task/chat/team),null=未归属(老行 + flat 模式 task job 路径)。
-- 纯附加、可空,不改任何金额。

ALTER TABLE "credit_ledger" ADD COLUMN "source" varchar(20);
