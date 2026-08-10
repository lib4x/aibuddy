-- Rename task_message.compression -> task_message.compaction
-- 概念校准:这一列装的是该 assistant message 对应的压缩存档(Compaction wrapper:
-- runSummary + originalTokens + summaryTokens + offloadPath)。"compression" 是泛
-- 化的动作词,"compaction" 是项目内对应的存档概念名,与 TS 类型 Compaction 对齐。
ALTER TABLE "task_message" RENAME COLUMN "compression" TO "compaction";
