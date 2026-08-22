/**
 * Workbench handoff ingestion — files scrapy-derived companies + signals into the
 * workbench WITHOUT an agent, then escalates only the genuinely ambiguous cases.
 *
 * Why deterministic-first: extraction, normalization, windowing, and impact/
 * confidence banding are settled rules — they belong in code, where they are
 * cheap, reproducible, and unit-tested. The LLM is reserved for what actually
 * needs judgment: adjudicating an ambiguous entity match, and synthesizing
 * insight / pitch / culture (which `company-enrich` already owns).
 *
 * This mirrors the ingestion split the service documents: `findCompanyCandidates`
 * does the deterministic lookup and "hands the agent candidates to ADJUDICATE —
 * the service never guesses a merge". This script implements the subset where
 * NO judgment is required, and writes the rest to an escalation file.
 *
 * Input: JSONL from `python -m jobspider.workbench.emit` in the aibuddy-scrapy
 * repo. One record per line: { contractVersion, findQuery, company, signal, ... }.
 *
 * Prereq: workbench tables exist (`pnpm --filter @aibuddy/server db:push`).
 * Run:
 *   pnpm --filter @aibuddy/server exec tsx scripts/workbench-ingest-handoff.ts \
 *     ../../aibuddy-scrapy/data/handoff/signals-2026-08-20.jsonl
 *   # add --dry-run to resolve + report without writing
 */

import "dotenv/config";

import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

import { createWorkbenchService } from "@aibuddy/workbench";
import type { Company, RecordSignalInput, UpsertCompanyInput } from "@aibuddy/common";

import { db } from "../src/db";
import { createWorkbenchRepository } from "../src/repositories/workbench-repository";

/** Contract version this script understands. Refuse anything else rather than guessing semantics. */
const SUPPORTED_CONTRACT_VERSION = 1;

interface HandoffRecord {
  contractVersion: number;
  findQuery: { name?: string; creditCode?: string; domain?: string };
  company: Omit<UpsertCompanyInput, "id">;
  signal: Omit<RecordSignalInput, "companyId">;
  externalIds?: Record<string, string>;
  unmapped?: Record<string, unknown>;
  jobs?: unknown[];
}

type Resolution =
  | { kind: "create" }
  | { kind: "match"; company: Company; reason: string }
  | { kind: "escalate"; reason: string; candidates: Company[] };

// ── CLI ──

const argv = process.argv.slice(2);
const dryRun = argv.includes("--dry-run");
const files = argv.filter((a) => !a.startsWith("--"));

if (files.length === 0) {
  console.error("usage: tsx scripts/workbench-ingest-handoff.ts <handoff.jsonl> [--dry-run]");
  process.exit(2);
}

// ── Deterministic entity resolution ──

/**
 * Decide match-vs-create WITHOUT an LLM, but only when the evidence is
 * unambiguous. Everything else escalates.
 *
 * The bar mirrors signal-scout's rule: match only on a credit-code/domain hit,
 * or an exact name PLUS corroborating city/industry. A duplicate is cheap to
 * merge later; a wrong merge corrupts the record — so when in doubt, escalate
 * rather than guess.
 */
function resolve_(record: HandoffRecord, candidates: Company[]): Resolution {
  if (candidates.length === 0) return { kind: "create" };

  // A credit-code / domain hit is definitive — the service returns at most one.
  if (record.findQuery.creditCode && candidates.length === 1) {
    return { kind: "match", company: candidates[0]!, reason: "creditCode 精确命中" };
  }
  if (record.findQuery.domain && candidates.length === 1) {
    return { kind: "match", company: candidates[0]!, reason: "domain 精确命中" };
  }

  if (candidates.length > 1) {
    return { kind: "escalate", reason: `同名候选 ${candidates.length} 家，需判断`, candidates };
  }

  // Single name hit: require city AND industry corroboration. Liepin's public
  // pages give neither credit code nor domain, so the name is all we matched on
  // — corroboration is the only thing standing between us and a wrong merge.
  const candidate = candidates[0]!;
  const cityOk = Boolean(record.company.city) && candidate.city === record.company.city;
  const industryOk = Boolean(record.company.industry) && candidate.industry === record.company.industry;

  if (cityOk && industryOk) {
    return { kind: "match", company: candidate, reason: "同名 + 城市/行业双佐证" };
  }
  return {
    kind: "escalate",
    reason:
      `同名单一候选但佐证不足（城市 ${candidate.city || "—"} vs ${record.company.city || "—"}，` +
      `行业 ${candidate.industry || "—"} vs ${record.company.industry || "—"}）`,
    candidates,
  };
}

// ── Main ──

async function main() {
  const service = createWorkbenchService(createWorkbenchRepository(db));

  const stats = {
    read: 0,
    badVersion: 0,
    created: 0,
    matched: 0,
    escalated: 0,
    signalsFiled: 0,
    signalsDeduped: 0,
    failed: 0,
  };
  const escalations: Array<HandoffRecord & { _reason: string; _candidates: unknown[] }> = [];

  for (const file of files) {
    const path = resolve(process.cwd(), file);
    const lines = readFileSync(path, "utf8").split("\n").filter((l) => l.trim().length > 0);
    console.log(`\n${path} — ${lines.length} 条记录${dryRun ? "（dry-run，不写库）" : ""}\n`);

    for (const line of lines) {
      stats.read++;
      let record: HandoffRecord;
      try {
        record = JSON.parse(line) as HandoffRecord;
      } catch {
        stats.failed++;
        console.log("  ✗ JSON 解析失败，跳过");
        continue;
      }

      if (record.contractVersion !== SUPPORTED_CONTRACT_VERSION) {
        // Refuse rather than best-effort: a silently drifted contract writes
        // wrong semantics into a production table, which is worse than failing.
        stats.badVersion++;
        console.log(
          `  ✗ 契约版本 ${record.contractVersion} 不受支持（本脚本支持 ${SUPPORTED_CONTRACT_VERSION}），跳过`,
        );
        continue;
      }

      const name = record.company.name;
      try {
        const candidates = await service.findCompanyCandidates(record.findQuery);
        const resolution = resolve_(record, candidates);

        if (resolution.kind === "escalate") {
          stats.escalated++;
          escalations.push({
            ...record,
            _reason: resolution.reason,
            _candidates: resolution.candidates.map((c) => ({
              id: c.id,
              name: c.name,
              city: c.city,
              industry: c.industry,
              status: c.status,
            })),
          });
          console.log(`  ⇧ ${name} — 升级给 agent/人工：${resolution.reason}`);
          continue;
        }

        if (dryRun) {
          const verb = resolution.kind === "create" ? "将创建" : `将更新（${resolution.reason}）`;
          console.log(`  · ${name} — ${verb}；信号 ${record.signal.type}/${record.signal.impact}`);
          if (resolution.kind === "create") stats.created++;
          else stats.matched++;
          continue;
        }

        // New companies land `needs_review` (the service enforces this) — the
        // human backstop for auto-filed entities stays intact.
        const company = await service.upsertCompany(
          resolution.kind === "create"
            ? record.company
            : { ...record.company, id: resolution.company.id },
        );
        if (resolution.kind === "create") stats.created++;
        else stats.matched++;

        const result = await service.recordSignal({ ...record.signal, companyId: company.id });
        if (result.deduped) stats.signalsDeduped++;
        else stats.signalsFiled++;

        console.log(
          `  ✓ ${name} — ${resolution.kind === "create" ? "已创建" : "已更新"}；` +
            `信号 ${record.signal.type}/${record.signal.impact} ` +
            `${result.deduped ? "（已存在，幂等跳过）" : "已入库"}`,
        );

        // Surface what the schema cannot store, instead of dropping it silently.
        if (record.unmapped?.headcountRaw) {
          console.log(`      ⓘ headcount 原文「${String(record.unmapped.headcountRaw)}」，入库仅存下界`);
        }
        if (record.externalIds && Object.keys(record.externalIds).length > 0) {
          console.log(`      ⓘ externalIds ${JSON.stringify(record.externalIds)} 未入库（schema 无该字段）`);
        }
      } catch (error) {
        stats.failed++;
        console.log(`  ✗ ${name} — 失败：${error instanceof Error ? error.message : String(error)}`);
      }
    }
  }

  if (escalations.length > 0) {
    const out = resolve(process.cwd(), "workbench-escalations.jsonl");
    writeFileSync(out, escalations.map((e) => JSON.stringify(e)).join("\n") + "\n", "utf8");
    console.log(`\n升级队列 → ${out}（交给 signal-scout / 人工判断实体归属）`);
  }

  console.log("\n汇总");
  console.log(`  读入            ${stats.read}`);
  console.log(`  新建公司        ${stats.created}（status=needs_review）`);
  console.log(`  匹配已有公司    ${stats.matched}`);
  console.log(`  升级待判断      ${stats.escalated}`);
  console.log(`  信号入库        ${stats.signalsFiled}`);
  console.log(`  信号幂等跳过    ${stats.signalsDeduped}`);
  console.log(`  契约版本不符    ${stats.badVersion}`);
  console.log(`  失败            ${stats.failed}`);

  process.exit(stats.failed > 0 ? 1 : 0);
}

void main();
