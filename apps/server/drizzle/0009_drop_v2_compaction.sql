-- M5 cleanup —— V4 是唯一压缩策略,V2 残留字段下线。
--
-- 删除范围:
--   task_message.compaction —— V2 per-turn Compaction(runSummary + tokens)jsonb 列
--
-- 残留的 task_message rows.compaction 数据丢弃(V2 历史压缩记录)。
-- task_message.role 仍允许 'meta'(compact_boundary)—— 老 task 可能还有历史 meta
-- 消息,V4 路径会自动过滤掉,不需要 DB 层面清理。
--
-- task.metadata jsonb 列里残留的 prevTurn / inFlightTurn.activatedExtraTurns 字段
-- 由 task-service.finalizeTurn 在下次写入时自然清掉(delete updatedMeta.prevTurn),
-- 不需要单独 SQL 迁移。
--
-- See `.claude/design/compaction-v4-decision-log.md` §17.4.

ALTER TABLE "task_message" DROP COLUMN IF EXISTS "compaction";
