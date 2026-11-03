/**
 * Workbench ingestion smoke test — drives the "signal → auto-file" loop directly
 * against the DB via the service (NO agent / model needed), so you can verify
 * S2 (find/dedupe) + S4 (record signal → auto-opportunity → rescore → idempotency)
 * before wiring the agent tool or a cron sweep.
 *
 * Prereq: workbench tables exist (`pnpm --filter @aibuddy/server db:push`).
 * Run:    pnpm --filter @aibuddy/server exec tsx scripts/workbench-ingest-smoke.ts
 *
 * Idempotent: reuses a fixed test company (credit code) + signal dedupe key, so
 * re-running exercises the "already exists" paths too.
 */

import "dotenv/config";

import { createWorkbenchService } from "@aibuddy/workbench";

import { db } from "../src/db";
import { createWorkbenchRepository } from "../src/repositories/workbench-repository";

const TEST_CODE = "TEST0000SMOKE00001";
const TEST_SIG_KEY = "smoke|2026-08-13|series-b";

let pass = 0;
let fail = 0;
function ok(label: string, cond: boolean, extra?: unknown) {
  if (cond) {
    pass++;
    console.log(`  ✓ ${label}${extra !== undefined ? ` — ${JSON.stringify(extra)}` : ""}`);
  } else {
    fail++;
    console.log(`  ✗ ${label}${extra !== undefined ? ` — ${JSON.stringify(extra)}` : ""}`);
  }
}

async function main() {
  const service = createWorkbenchService(createWorkbenchRepository(db));
  console.log("\nWorkbench ingestion smoke test\n");

  // ── S2: find by credit code (dedupe lookup) ──
  console.log("S2 · find_company by credit code");
  const found = await service.findCompanyCandidates({ creditCode: TEST_CODE });
  ok("lookup returns an array", Array.isArray(found), { count: found.length });

  // ── S2: upsert — create if absent, else reuse ──
  console.log("\nS2 · upsert_company (create-or-reuse)");
  let companyId: string;
  if (found[0]) {
    companyId = found[0].id;
    ok("reused existing test company", true, { companyId });
  } else {
    const created = await service.upsertCompany({
      name: "冒烟测试科技",
      unifiedSocialCreditCode: TEST_CODE,
      industry: "AI 基础设施",
      stage: "B轮",
      city: "上海",
      headcount: 120,
      foundedYear: 2022,
      investors: ["测试资本"],
      description: "冒烟测试用的临时公司档案。",
    });
    companyId = created.id;
    ok("created new company as needs_review", created.status === "needs_review", {
      companyId,
      status: created.status,
    });
  }

  // find by name should now surface it (fuzzy match)
  const byName = await service.findCompanyCandidates({ name: "冒烟测试" });
  ok(
    "find by name surfaces the company",
    byName.some((c) => c.id === companyId),
    { count: byName.length },
  );

  // ── S4: record signal → auto-opportunity + rescore ──
  console.log("\nS4 · record_signal (first time)");
  const first = await service.recordSignal({
    companyId,
    type: "fin",
    impact: "strong",
    occurredAt: "2026-08-13",
    title: "完成 B 轮融资（冒烟测试）",
    detail: "资金用于扩编基础设施团队。",
    impliedRoles: ["推理引擎架构师", "SRE"],
    source: "冒烟测试来源",
    confidence: "high",
    dedupeKey: TEST_SIG_KEY,
  });
  ok("first record is NOT deduped", first.deduped === false, { deduped: first.deduped });
  ok("an opportunity was auto-created", Boolean(first.opportunity), { opportunityId: first.opportunity?.id });
  ok("opportunity fit is pending (no firm data)", first.opportunity?.fitPending === true, {
    fit: first.opportunity?.fit,
    fitPending: first.opportunity?.fitPending,
  });

  // ── S4: idempotency — same dedupe key is a no-op ──
  console.log("\nS4 · record_signal (same event again → dedupe)");
  const second = await service.recordSignal({
    companyId,
    type: "fin",
    impact: "strong",
    occurredAt: "2026-08-13",
    title: "完成 B 轮融资（冒烟测试）",
    source: "冒烟测试来源",
    confidence: "high",
    dedupeKey: TEST_SIG_KEY,
  });
  ok("second record IS deduped", second.deduped === true, { deduped: second.deduped });
  ok("no new opportunity on dedupe", second.opportunity === null, { opportunity: second.opportunity });

  // ── verify persisted state ──
  console.log("\nVerify · getCompanyDetail + listOpportunities");
  const detail = await service.getCompanyDetail(companyId);
  ok("company score was set from the signal", (detail.company.score ?? 0) > 0, { score: detail.company.score });
  ok("company has >= 1 signal", detail.signals.length >= 1, { signals: detail.signals.length });
  const opps = (await service.listOpportunities()).filter((o) => o.companyId === companyId);
  ok("company has >= 1 opportunity", opps.length >= 1, { opportunities: opps.length });

  console.log(`\nResult: ${pass} passed, ${fail} failed.\n`);
  process.exit(fail === 0 ? 0 : 1);
}

main().catch((err) => {
  console.error("\nSmoke test crashed:", err);
  process.exit(1);
});
