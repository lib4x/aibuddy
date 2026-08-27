/**
 * Dossier 草稿服务 —— 「AI 起草 + 人确认」第三补齐模式的后端。
 *
 * 与 enrich 的 fire-and-forget agent pass 不同,这里是一次**同步**的结构化生成
 * (aiGenerateStructured,单步,非 agent loop):给公司身份 + 在招职位薪资做输入,
 * 起草一份薪酬带宽草稿并**原样返回,不落库**。人工在表单里改完确认后,才经
 * saveDossierSection 写入。P1 仅 hiring·salaryBands。
 */
import { and, eq } from "drizzle-orm";
import { z } from "zod";

import type { DossierSectionDraft, EnrichFocusInput } from "@aibuddy/common";
import { aiGenerateStructured } from "@aibuddy/ai";
import { AppError } from "@aibuddy/errors";

import { createLogger } from "@/lib/logger";
import type { Database } from "@/db";
import { model, tierConfig } from "@/db/schemas";
import { createJobRepository } from "@/repositories/talent-repository";
import { createWorkbenchRepository } from "@/repositories/workbench-repository";

const log = createLogger("dossier-draft");

const salaryDraftSchema = z.object({
  salaryBands: z
    .array(
      z.object({
        band: z.string().describe("职级 / 级别标签,如 '算法架构师 / P7'"),
        low: z.number().describe("该档年薪下沿(万/年)"),
        high: z.number().describe("该档年薪上沿(万/年),≥ low"),
      }),
    )
    .describe("3–5 档薪酬带宽,由高到低"),
});

export interface DossierDraftService {
  /** Draft a dossier gap for the human to confirm. Empty object when the gap isn't draftable yet. */
  draft(companyId: string, focus: EnrichFocusInput): Promise<DossierSectionDraft>;
}

export function createDossierDraftService(db: Database): DossierDraftService {
  const workbench = createWorkbenchRepository(db);
  const jobs = createJobRepository(db);

  /** The default tier's model — a sane system model for ad-hoc (non-task) generation. */
  async function defaultModelId(): Promise<string> {
    const [row] = await db
      .select({ id: tierConfig.defaultModelId })
      .from(tierConfig)
      .where(and(eq(tierConfig.isDefault, true)))
      .limit(1);
    if (!row?.id) {
      // Fall back to any active model so the draft still works pre-tier-seed.
      const [any] = await db.select({ id: model.id }).from(model).limit(1);
      if (!any) throw AppError.validation("No model available to draft with");
      return any.id;
    }
    return row.id;
  }

  async function draftSalaryBands(companyId: string): Promise<DossierSectionDraft> {
    const company = await workbench.getCompany(companyId);
    if (!company) throw AppError.notFound("Company not found");
    const openJobs = await jobs.listJobsByCompany(companyId);

    const facts = [
      company.industry,
      company.stage,
      company.city,
      company.headcount != null ? `${company.headcount}人` : null,
    ]
      .filter(Boolean)
      .join(" · ");
    const jobLines = openJobs
      .map((j) => {
        const pay = j.salary ? `${j.salary.min}-${j.salary.max}万/年` : "薪资未公开";
        return `- ${j.title}${j.seniority ? `(${j.seniority})` : ""}${j.experience ? ` · ${j.experience}` : ""} · ${pay}`;
      })
      .join("\n");

    const instructions =
      "你是猎头团队的薪酬研究助手。根据公司身份与其在招职位的薪资区间,起草该公司的薪酬带宽草稿:" +
      "单位万/年,按职级/级别分 3–5 档,每档 high ≥ low。这是交给顾问**确认**的草稿,不是定论;" +
      "只在给定信息上合理推断,信息不足时给保守区间,绝不编造精确到个人的数字。";
    const prompt =
      `公司:${company.name}${facts ? ` —— ${facts}` : ""}\n\n` +
      `在招职位(用于推断分档与区间):\n${jobLines || "(暂无在招职位,按行业常识给保守草稿)"}`;

    const { output } = await aiGenerateStructured({
      modelId: await defaultModelId(),
      instructions,
      prompt,
      schema: salaryDraftSchema,
    });
    // Normalize: drop empties, ensure high ≥ low.
    const salaryBands = (output?.salaryBands ?? [])
      .filter((b) => b.band.trim())
      .map((b) => ({ band: b.band.trim(), low: Math.min(b.low, b.high), high: Math.max(b.low, b.high) }));
    log.info("dossier.draft.salary", { companyId, count: salaryBands.length });
    return { salaryBands };
  }

  return {
    async draft(companyId: string, focus: EnrichFocusInput): Promise<DossierSectionDraft> {
      // P1: only hiring·salaryBands is draftable. Other gaps return an empty draft
      // (the form opens blank) until their drafters land.
      if (focus.section === "hiring" && focus.field === "salaryBands") return draftSalaryBands(companyId);
      return {};
    },
  };
}
