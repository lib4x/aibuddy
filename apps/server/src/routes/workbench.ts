import { Hono } from "hono";
import { z } from "zod";

import { claimOpportunitySchema, saveCompanyResearchSchema, saveDossierSectionSchema } from "@aibuddy/common";
import { createTaskService } from "@aibuddy/core";
import { createMatchingService, createWorkbenchService } from "@aibuddy/workbench";

import { h } from "@/lib/h";
import type { AppEnv } from "@/lib/types";
import { db } from "@/db";
import {
  createCandidateRepository,
  createJobMatchRepository,
  createJobRepository,
} from "@/repositories/talent-repository";
import { createTaskRepository } from "@/repositories/task-repository";
import { createWorkbenchRepository } from "@/repositories/workbench-repository";
import { serverServices } from "@/service-registry";
import { createCompanyIntelService } from "@/services/company-intel-service";
import { createTalentPortraitService } from "@/services/talent-portrait-service";

const app = new Hono<AppEnv>();

const workbenchService = createWorkbenchService(createWorkbenchRepository(db));
// Matching service here serves a company's real job postings on the 360.
const matchingService = createMatchingService({
  candidates: createCandidateRepository(db),
  jobs: createJobRepository(db),
  matches: createJobMatchRepository(db),
  companies: createWorkbenchRepository(db),
});
const taskService = createTaskService(createTaskRepository(db));
// AI 人才画像 —— 同步文本生成,落库到 candidate.ai_portrait。
const portraitService = createTalentPortraitService(db);
// 商机情报官 —— 交互式富化对话的 find-or-create 生命周期(流式复用共享 /tasks/:id/messages)。
// 所有「AI 补齐」(块/区/整家)都统一到这个对话;不再有 fire-and-forget 富化 pass。
const intelService = createCompanyIntelService({
  workbench: workbenchService,
  taskService,
  settings: serverServices.setting,
});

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

// 人才流动: inflow / outflow employers derived from pooled resume adjacency.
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
  h({ auth: true }, async ({ params }) => workbenchService.confirmCompany(params.id)),
);

// 商机情报官 —— 开(find-or-create)这家公司的交互式富化对话,返回 { taskId, created }。客户端随后走
// 共享任务端点(POST /api/tasks/:id/messages)流式:company_intel scenario 在建 task 时已持久化,每
// 回合由 rehydrateScenario 还原,故无需情报专属流式路由。`seed` = 分区/块级「AI 补齐」的聚焦 prompt。
app.post(
  "/companies/:id/intel",
  h({ auth: true, body: z.object({ seed: z.string().optional() }) }, async ({ user, params, body }) =>
    intelService.openIntel(user.id, params.id, body.seed),
  ),
);

// 人工补齐 — the client write path for a dossier section (对话外的直接录入). Reuses the exact service
// method the agent's workbench_save_dossier_section calls; provenance defaults to 「人工录入」. Flips
// the section to confirmed.
app.patch(
  "/companies/:id/dossier",
  h({ auth: true, body: saveDossierSectionSchema }, async ({ params, body }) =>
    workbenchService.saveDossierSection({ ...body, companyId: params.id }, { filledBy: "human" }),
  ),
);

// 人工补齐 · 商机结论 + 开场白(insight/pitch)—— 走 saveCompanyResearch(与 dossier 深度段不同的写入
// 通路)。同样标 provenance=human,section 翻 confirmed。
app.patch(
  "/companies/:id/research",
  h({ auth: true, body: saveCompanyResearchSchema }, async ({ params, body }) =>
    workbenchService.saveCompanyResearch({ ...body, companyId: params.id }, { filledBy: "human", source: "人工录入" }),
  ),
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
