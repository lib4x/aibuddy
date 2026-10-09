/**
 * 人才画像生成服务 —— BD 人才详情右栏「AI 人才画像」的后端能力。
 *
 * 与情报官的交互式富化对话不同,这里是一次**同步**的文本生成
 * (aiGenerateText,单步,非 agent loop):把候选人的结构化档案(定位 / 市场分位 /
 * 意向 / 亮点 / 风险)喂给模型,合成一段面向顾问的画像,**落库**到
 * candidate.ai_portrait 并返回更新后的完整档案。顾问点「重新生成」即重跑。
 */
import { and, eq } from "drizzle-orm";

import type { Candidate } from "@aibuddy/common";
import { aiGenerateText } from "@aibuddy/ai";
import { AppError } from "@aibuddy/errors";

import { createLogger } from "@/lib/logger";
import type { Database } from "@/db";
import { model, tierConfig } from "@/db/schemas";
import { createCandidateRepository } from "@/repositories/talent-repository";

const log = createLogger("talent-portrait");

export interface TalentPortraitService {
  /** Generate + persist a one-paragraph AI portrait for a candidate; returns the updated profile. */
  generate(candidateId: string): Promise<Candidate>;
}

export function createTalentPortraitService(db: Database): TalentPortraitService {
  const candidates = createCandidateRepository(db);

  /** The default tier's model — a sane system model for ad-hoc (non-task) generation. */
  async function defaultModelId(): Promise<string> {
    const [row] = await db
      .select({ id: tierConfig.defaultModelId })
      .from(tierConfig)
      .where(and(eq(tierConfig.isDefault, true)))
      .limit(1);
    if (row?.id) return row.id;
    // Fall back to any active model so generation still works pre-tier-seed.
    const [any] = await db.select({ id: model.id }).from(model).limit(1);
    if (!any) throw AppError.validation("No model available to generate with");
    return any.id;
  }

  return {
    async generate(candidateId: string): Promise<Candidate> {
      const candidate = await candidates.getCandidate(candidateId);
      if (!candidate) throw AppError.notFound("Candidate not found");

      const facts = [
        candidate.headline,
        candidate.currentCompany ? `现任 ${candidate.currentCompany}` : null,
        candidate.func,
        candidate.years ? `${candidate.years} 年经验` : null,
        candidate.expectedSalary
          ? `期望 ${candidate.expectedSalary.min}-${candidate.expectedSalary.max} 万/年`
          : null,
        typeof candidate.marketPct === "number" ? `市场分位 ${candidate.marketPct}` : null,
        typeof candidate.expectationPct === "number" ? `期望分位 ${candidate.expectationPct}` : null,
        `流动意向 ${candidate.intent}`,
        candidate.intentNote,
      ]
        .filter(Boolean)
        .join(" · ");
      const skills = candidate.skills
        .slice(0, 8)
        .map((s) => s.name)
        .join("、");
      const highlights = candidate.highlights
        .slice(0, 4)
        .map((h) => `- ${h}`)
        .join("\n");
      const risks = candidate.risks.length ? candidate.risks.map((r) => `- ${r}`).join("\n") : "(暂无)";

      const instructions =
        "你是资深猎头顾问的助手。基于候选人的结构化档案,写一段面向 BD 顾问的「人才画像」:" +
        "一段话(不超过 90 字),点明能力定位 × 市场位置 × 流动意向 × 需要注意的点,帮助顾问 3 秒判断能不能撬、怎么撬。" +
        "只在给定信息上合理推断,信息不足处不编造精确数字;直接输出画像正文,不要标题、不要分点、不要客套。";
      const prompt =
        `候选人:${candidate.name}\n身份 / 定位:${facts}\n` +
        `核心技能:${skills || "(未采集)"}\n简介:${candidate.summary || "(无)"}\n` +
        `亮点:\n${highlights || "(无)"}\n关注点 / 风险:\n${risks}`;

      const { text } = await aiGenerateText({
        usageSource: "workbench_portrait",
        modelId: await defaultModelId(),
        instructions,
        prompt,
        maxOutputTokens: 400,
        functionId: "workbench.talent-portrait",
      });
      const aiPortrait = text.trim();
      if (!aiPortrait) throw AppError.validation("Portrait generation returned empty");

      const updated = await candidates.updateCandidate(candidateId, { aiPortrait });
      log.info("talent.portrait.generated", { candidateId, length: aiPortrait.length });
      return updated;
    },
  };
}
