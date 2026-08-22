import { Hono } from "hono";

import type { AppMessage, CompanyDetail, DossierSection } from "@aibuddy/common";
import { claimOpportunitySchema } from "@aibuddy/common";
import { createTaskService } from "@aibuddy/core";
import { createWorkbenchService } from "@aibuddy/workbench";

import { h } from "@/lib/h";
import { createLogger } from "@/lib/logger";
import { buildSystemAuthUser, drainSseBody } from "@/lib/system-task";
import type { AppEnv } from "@/lib/types";
import { db } from "@/db";
import { createTaskRepository } from "@/repositories/task-repository";
import { createWorkbenchRepository } from "@/repositories/workbench-repository";
import { taskOrchestrator } from "@/routes/tasks";

const app = new Hono<AppEnv>();

const log = createLogger("workbench-route");
const workbenchService = createWorkbenchService(createWorkbenchRepository(db));
const taskService = createTaskService(createTaskRepository(db));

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
 * runScope and the workbench tools default their companyId to it.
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

/** PUBLIC pass kickoff — company-enrich skill (Tier-A + insight/pitch/culture). */
function buildEnrichPrompt(detail: CompanyDetail): string {
  return [
    `使用 company-enrich skill 富化公司「${detail.company.name}」。本次运行已锁定该公司,workbench 工具无需再传 companyId(get_company / save_research / upsert_company 省略即作用于本公司)。`,
    "",
    buildSnapshotBlock(detail),
    "",
    "## 你的任务",
    "公开来源优先补齐 Tier-A(upsert_company,省略 id)、商机结论 + 话术 + 文化(save_research,省略 id,每条带来源/证据);公开拿不到的深度 section 用 exhaustedSections 标记(org / hiring / reputation),不要编造。已是 confirmed 的 section 不要重复或覆盖。",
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
 * Spawn a background enrichment task owned by the triggering user, scoped to the
 * company via runScope. Mirrors the schedule fire path: create → orchestrator.execute
 * → drain the SSE body (no HTTP consumer waits). Fire-and-forget — never blocks the
 * caller. `finalize` clears a stuck `enriching` flag.
 */
async function runScopedEnrichTask(companyId: string, userId: string, promptText: string): Promise<void> {
  const message: AppMessage = {
    id: crypto.randomUUID(),
    role: "user",
    parts: [{ type: "text", text: promptText }],
  };
  const finalize = () =>
    void workbenchService
      .finalizeEnrichment(companyId)
      .catch((err) => log.error("workbench.enrich.finalize_failed", { companyId, err }));
  try {
    const { task } = await taskService.create(userId, { message });
    const response = await taskOrchestrator.execute(
      task.id,
      buildSystemAuthUser(userId),
      { id: message.id, message },
      { companyId },
    );
    if (response.body) void drainSseBody(response.body, log).finally(finalize);
    else {
      log.warn("workbench.enrich.no_body", { companyId, taskId: task.id });
      finalize();
    }
  } catch (err) {
    log.error("workbench.enrich.spawn_failed", { companyId, err }, "Could not spawn enrich task");
    finalize();
  }
}

/** Flip the dossier to `enriching` (guarded) and, only if this call started it, spawn the given pass. */
async function startEnrichment(companyId: string, userId: string, kind: "public" | "deep"): Promise<void> {
  const { started, detail } = await workbenchService.beginEnrichment(companyId);
  if (!started) return;
  const prompt = kind === "deep" ? buildDeepEnrichPrompt(detail) : buildEnrichPrompt(detail);
  void runScopedEnrichTask(companyId, userId, prompt);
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
  h({ auth: true }, async ({ user, params }) => {
    // Manual "深化 / 重新富化" (PUBLIC pass) from the 360. beginEnrichment flips the
    // dossier to `enriching` (guarded against a double run) and returns the fresh 360
    // so the client shows "富化中" immediately; the pass itself runs in the background.
    const { started, detail } = await workbenchService.beginEnrichment(params.id);
    if (started) void runScopedEnrichTask(detail.company.id, user.id, buildEnrichPrompt(detail));
    return detail;
  }),
);

app.post(
  "/companies/:id/deep-enrich",
  h({ auth: true }, async ({ user, params }) => {
    // Manual "深挖" (TARGETED pass) — fills the public_exhausted deep sections
    // (org / hiring / reputation) from the company's own public careers site. Same guard
    // + badge as enrich; degrades to a report when no careers endpoint can be reached.
    const { started, detail } = await workbenchService.beginEnrichment(params.id);
    if (started) void runScopedEnrichTask(detail.company.id, user.id, buildDeepEnrichPrompt(detail));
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
