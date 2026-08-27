import { Hono } from "hono";

import type { CompanyDetail, DossierSection, EnrichFocusInput } from "@aibuddy/common";
import {
  claimOpportunitySchema,
  enrichFocusSchema,
  saveCompanyResearchSchema,
  saveDossierSectionSchema,
} from "@aibuddy/common";
import { createTaskService, deepEnrichScenario, enrichScenario } from "@aibuddy/core";
import { createMatchingService, createWorkbenchService } from "@aibuddy/workbench";

import { h } from "@/lib/h";
import { createLogger } from "@/lib/logger";
import { spawnScenarioTask } from "@/lib/system-task";
import type { AppEnv } from "@/lib/types";
import { db } from "@/db";
import {
  createCandidateRepository,
  createJobMatchRepository,
  createJobRepository,
} from "@/repositories/talent-repository";
import { createTaskRepository } from "@/repositories/task-repository";
import { createWorkbenchRepository } from "@/repositories/workbench-repository";
import { taskOrchestrator } from "@/routes/tasks";
import { createDossierDraftService } from "@/services/dossier-draft-service";
import { createTalentPortraitService } from "@/services/talent-portrait-service";

const app = new Hono<AppEnv>();

const log = createLogger("workbench-route");
const workbenchService = createWorkbenchService(createWorkbenchRepository(db));
// Matching service here only to serve a company's real job postings on the 360.
const matchingService = createMatchingService({
  candidates: createCandidateRepository(db),
  jobs: createJobRepository(db),
  matches: createJobMatchRepository(db),
  companies: createWorkbenchRepository(db),
});
const taskService = createTaskService(createTaskRepository(db));
// AI 起草(第三补齐模式)—— 同步结构化生成,返回草稿不落库。
const draftService = createDossierDraftService(db);
// AI 人才画像 —— 同步文本生成,落库到 candidate.ai_portrait。
const portraitService = createTalentPortraitService(db);

const SIG_LABEL: Record<string, string> = {
  fin: "融资",
  hire: "招聘激增",
  exec: "高管变动",
  biz: "新业务/新址",
  bid: "招投标/资质",
  risk: "裁员/舆情",
  brand: "雇主品牌",
};

const DOSSIER_SECTIONS: DossierSection[] = ["insight", "pitch", "org", "hiring", "reputation"];

/**
 * Pre-fetched 360 snapshot (identity + in-file signals + per-section status) as a
 * message block. Both enrich passes embed it so the agent reasons over it directly
 * — no first-turn `workbench_get_company`. No raw UUID: the run is scoped via
 * the enrich scenario and the workbench tools default their companyId to it.
 */
function buildSnapshotBlock(detail: CompanyDetail): string {
  const { company: c, signals, dossier } = detail;
  const facts =
    [
      c.industry,
      c.stage,
      c.district ? `${c.city}·${c.district}` : c.city,
      c.headcount != null ? `${c.headcount}人` : null,
      c.foundedYear != null ? `成立${c.foundedYear}` : null,
      c.investors.length ? c.investors.join("/") : null,
      c.domain ? `域名 ${c.domain}` : null,
      c.unifiedSocialCreditCode ? `信用代码 ${c.unifiedSocialCreditCode}` : null,
    ]
      .filter(Boolean)
      .join(" · ") || "(Tier-A 多为空,待你补齐)";

  const sigLines = signals.length
    ? signals
        .slice(0, 20)
        .map((s) => {
          const ev = s.provenance.evidence ? ` 证据「${s.provenance.evidence.slice(0, 120)}」` : "";
          return `- [${SIG_LABEL[s.type] ?? s.type}] ${s.occurredAt} ${s.title} —— 来源 ${s.provenance.source}${ev}`;
        })
        .join("\n")
    : "(暂无在库信号)";

  const status = dossier?.sectionStatus ?? {};
  const statusLine = DOSSIER_SECTIONS.map((k) => `${k}:${status[k] ?? "pending"}`).join(" · ");

  return [
    "## 当前档案快照(起手已读,勿再调用 workbench_get_company)",
    `身份:${facts}`,
    `简介:${c.description || "(空,待补)"}`,
    "",
    `### 在库信号(${signals.length} 条)`,
    sigLines,
    "",
    "### Dossier 各 section 状态(confirmed=已填勿覆盖;public_exhausted=公网搜索已尽,待定向采集或人工;pending=未采集)",
    statusLine,
  ].join("\n");
}

/** 聚焦指令 —— 把富化收窄到单个缺口(来自逐槽「AI 补齐」),空 focus 则整份 dossier。 */
function focusLine(focus?: EnrichFocusInput): string {
  if (!focus?.section && !focus?.field) return "";
  const where = [focus.section, focus.field].filter(Boolean).join(" · ");
  return `\n## 本次聚焦\n只补齐「${where}」这一个缺口,其余 section / 字段一律不动。此为逐槽补齐,尽量快、只落这一处。`;
}

/** PUBLIC pass kickoff — company-enrich skill (Tier-A + insight/pitch/culture). */
function buildEnrichPrompt(detail: CompanyDetail, focus?: EnrichFocusInput): string {
  return [
    `使用 company-enrich skill 富化公司「${detail.company.name}」。本次运行已锁定该公司,workbench 工具无需再传 companyId(get_company / save_research / upsert_company 省略即作用于本公司)。`,
    "",
    buildSnapshotBlock(detail),
    "",
    "## 你的任务",
    "公开来源优先补齐 Tier-A(upsert_company,省略 id)、商机结论 + 话术 + 文化(save_research,省略 id,每条带来源/证据);公开拿不到的深度 section 用 exhaustedSections 标记(org / hiring / reputation),不要编造。已是 confirmed 的 section 不要重复或覆盖。",
    focusLine(focus),
  ].join("\n");
}

/** TARGETED pass kickoff — company-deep-enrich skill (careers-site fetch fills the public_exhausted deep sections). */
function buildDeepEnrichPrompt(detail: CompanyDetail): string {
  return [
    `使用 company-deep-enrich skill 私域深挖公司「${detail.company.name}」。本次运行已锁定该公司,workbench 工具无需再传 companyId(save_dossier_section 省略即作用于本公司)。`,
    "",
    buildSnapshotBlock(detail),
    "",
    "## 你的任务",
    "只处理上面状态为 public_exhausted 的 section(org / hiring / reputation)。数据源是该公司**自己的公开招聘站 / ATS 职位页**(官网 careers、Moka、飞书招聘、Greenhouse、Lever 等),用 shell + curl 读,优先找返回 JSON 的接口而不是 SPA 空壳页;先看 robots.txt 并遵守。把结构化数据经 workbench_save_dossier_section 落库(省略 companyId,每个 section 带 evidence 来源)。招聘站通常只能给出 hiringRhythm / roleAging / departments;salaryBands、headcountTrend、人才流动、reviews、risks 没有公开来源,报告需人工补齐即可,绝不编造。登录墙后的站点(LinkedIn / 脉脉 / BOSS直聘 / 猎聘 / 看准网)永久不在范围内,不要尝试、也不要去找浏览器工具。",
  ].join("\n");
}

/**
 * Spawn a background enrichment pass for a company. Thin adapter over the shared
 * `spawnScenarioTask` — maps (companyId, kind) → the enrich / deep_enrich scenario
 * (which decides the loadout + the tools' default companyId) + `finalizeEnrichment`
 * (which clears a stuck `enriching` flag).
 */
function spawnEnrichTask(companyId: string, userId: string, promptText: string, kind: "enrich" | "deep_enrich"): void {
  spawnScenarioTask(
    { taskService, taskOrchestrator },
    {
      userId,
      prompt: promptText,
      scenario: kind === "deep_enrich" ? deepEnrichScenario(companyId) : enrichScenario(companyId),
      onSettle: () =>
        void workbenchService
          .finalizeEnrichment(companyId)
          .catch((err) => log.error("workbench.enrich.finalize_failed", { companyId, err })),
    },
    log,
  );
}

/** Flip the dossier to `enriching` (guarded) and, only if this call started it, spawn the given pass. */
async function startEnrichment(companyId: string, userId: string, kind: "public" | "deep"): Promise<void> {
  const { started, detail } = await workbenchService.beginEnrichment(companyId);
  if (!started) return;
  const prompt = kind === "deep" ? buildDeepEnrichPrompt(detail) : buildEnrichPrompt(detail);
  spawnEnrichTask(companyId, userId, prompt, kind === "deep" ? "deep_enrich" : "enrich");
}

// ── Review queue (human backstop for auto-filed companies) ──

app.get(
  "/review-queue",
  h({ auth: true }, async () => workbenchService.listReviewQueue()),
);

// ── Companies ──

app.get(
  "/companies",
  h({ auth: true }, async () => workbenchService.listCompanies()),
);

app.get(
  "/companies/:id",
  h({ auth: true }, async ({ params }) => workbenchService.getCompanyDetail(params.id)),
);

// Real job postings for a company — the 招聘信息 on the 360.
app.get(
  "/companies/:id/jobs",
  h({ auth: true }, async ({ params }) => matchingService.listJobsByCompany(params.id)),
);

// 人才流动: inflow / outflow employers derived from pooled résumé adjacency.
app.get(
  "/companies/:id/talent-flow",
  h({ auth: true }, async ({ params }) => matchingService.getTalentFlow(params.id)),
);

// BD job detail: real posting + company + sibling openings + pooled-candidate matches.
app.get(
  "/jobs/:id",
  h({ auth: true }, async ({ params }) => matchingService.getWorkbenchJobDetail(params.id)),
);

// ── Talent pool ──
app.get(
  "/talents",
  h({ auth: true }, async () => matchingService.listCandidates()),
);

app.get(
  "/talents/:id",
  h({ auth: true }, async ({ params }) => matchingService.getCandidate(params.id)),
);

// AI 人才画像 —— 同步生成一段画像并落库,返回更新后的完整档案。
app.post(
  "/talents/:id/portrait",
  h({ auth: true }, async ({ params }) => portraitService.generate(params.id)),
);

app.post(
  "/companies/:id/confirm",
  h({ auth: true }, async ({ user, params }) => {
    const company = await workbenchService.confirmCompany(params.id);
    // Confirmed → deepen it (public pass). Fire-and-forget; runs in the background.
    void startEnrichment(company.id, user.id, "public");
    return company;
  }),
);

app.post(
  "/companies/:id/enrich",
  h({ auth: true, body: enrichFocusSchema }, async ({ user, params, body }) => {
    // Manual "深化 / 重新富化" (PUBLIC pass) from the 360. beginEnrichment flips the
    // dossier to `enriching` (guarded against a double run) and returns the fresh 360
    // so the client shows "富化中" immediately; the pass itself runs in the background.
    // An optional `focus` narrows the pass to a single gap (逐槽「AI 补齐」).
    const { started, detail } = await workbenchService.beginEnrichment(params.id);
    if (started) spawnEnrichTask(detail.company.id, user.id, buildEnrichPrompt(detail, body), "enrich");
    return detail;
  }),
);

// 人工补齐 — the client write path for a dossier section (人怎么补). Reuses the exact
// service method the agent's workbench_save_dossier_section calls; provenance is the
// evidence string (form defaults it to 「人工录入」). Flips the section to confirmed.
app.patch(
  "/companies/:id/dossier",
  h({ auth: true, body: saveDossierSectionSchema }, async ({ params, body }) =>
    workbenchService.saveDossierSection({ ...body, companyId: params.id }, { filledBy: "human" }),
  ),
);

// AI 起草 — synchronous draft for a dossier gap (人确认前的草稿), NOT persisted. The
// client prefills the manual form with it; the human confirms via the PATCH above.
app.post(
  "/companies/:id/dossier/draft",
  h({ auth: true, body: enrichFocusSchema }, async ({ params, body }) => draftService.draft(params.id, body)),
);

// 人工补齐 · 商机结论 + 开场白(insight/pitch)—— 走 saveCompanyResearch(与 dossier 深度段
// 不同的写入通路)。同样标 provenance=human,section 翻 confirmed。
app.patch(
  "/companies/:id/research",
  h({ auth: true, body: saveCompanyResearchSchema }, async ({ params, body }) =>
    workbenchService.saveCompanyResearch({ ...body, companyId: params.id }, { filledBy: "human", source: "人工录入" }),
  ),
);

app.post(
  "/companies/:id/deep-enrich",
  h({ auth: true }, async ({ user, params }) => {
    // Manual "深挖" (TARGETED pass) — fills the public_exhausted deep sections
    // (org / hiring / reputation) from the company's own public careers site. Same guard
    // + badge as enrich; degrades to a report when no careers endpoint can be reached.
    const { started, detail } = await workbenchService.beginEnrichment(params.id);
    if (started) spawnEnrichTask(detail.company.id, user.id, buildDeepEnrichPrompt(detail), "deep_enrich");
    return detail;
  }),
);

app.delete(
  "/companies/:id",
  h({ auth: true }, async ({ params }) => {
    await workbenchService.rejectCompany(params.id);
    return { ok: true };
  }),
);

// ── Opportunities ──

app.get(
  "/opportunities",
  h({ auth: true }, async () => workbenchService.listOpportunities()),
);

app.post(
  "/opportunities/:id/claim",
  h({ auth: true, body: claimOpportunitySchema }, async ({ params, body }) =>
    workbenchService.claimOpportunity(params.id, body.ownerId),
  ),
);

export default app;
