/**
 * Validate a scrapy handoff file against the REAL workbench zod schemas.
 *
 * This is the contract gate. It imports the same schemas the agent tools and the
 * service validate against, so a drift between the scrapy emitter and the
 * workbench contract fails here — before anything touches the database.
 *
 * Needs no DB connection (pure schema validation), so it is safe to run anywhere.
 *
 * Run:
 *   pnpm --filter @aibuddy/server exec tsx scripts/workbench-validate-handoff.ts \
 *     ../../aibuddy-scrapy/data/handoff/signals-2026-08-20.jsonl
 */

import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { findCompanyQuerySchema, recordSignalSchema, upsertCompanySchema } from "@aibuddy/common";

const SUPPORTED_CONTRACT_VERSION = 1;

const files = process.argv.slice(2).filter((a) => !a.startsWith("--"));
if (files.length === 0) {
  console.error("usage: tsx scripts/workbench-validate-handoff.ts <handoff.jsonl>");
  process.exit(2);
}

let checked = 0;
let failed = 0;

for (const file of files) {
  const path = resolve(process.cwd(), file);
  const lines = readFileSync(path, "utf8")
    .split("\n")
    .filter((l) => l.trim().length > 0);
  console.log(`\n${path} — ${lines.length} 条记录`);

  lines.forEach((line, index) => {
    checked++;
    const label = `  [${index + 1}]`;
    let record: Record<string, unknown>;
    try {
      record = JSON.parse(line) as Record<string, unknown>;
    } catch (error) {
      failed++;
      console.log(`${label} ✗ JSON 解析失败：${error instanceof Error ? error.message : String(error)}`);
      return;
    }

    const problems: string[] = [];

    if (record.contractVersion !== SUPPORTED_CONTRACT_VERSION) {
      problems.push(`contractVersion ${String(record.contractVersion)} ≠ ${SUPPORTED_CONTRACT_VERSION}`);
    }

    const query = findCompanyQuerySchema.safeParse(record.findQuery);
    if (!query.success)
      problems.push(`findQuery: ${query.error.issues.map((i) => `${i.path.join(".")} ${i.message}`).join("; ")}`);

    const company = upsertCompanySchema.safeParse(record.company);
    if (!company.success)
      problems.push(`company: ${company.error.issues.map((i) => `${i.path.join(".")} ${i.message}`).join("; ")}`);

    // `companyId` is filled by the ingest script after entity resolution, so it
    // is absent from the handoff — inject a placeholder to validate the rest.
    const signal = recordSignalSchema.safeParse({
      ...(record.signal as Record<string, unknown>),
      companyId: "00000000-0000-0000-0000-000000000000",
    });
    if (!signal.success)
      problems.push(`signal: ${signal.error.issues.map((i) => `${i.path.join(".")} ${i.message}`).join("; ")}`);

    // signal-scout's non-negotiable discipline: no source, no signal.
    const raw = record.signal as { sourceUrl?: string; evidence?: string; occurredAt?: string };
    if (!raw?.sourceUrl) problems.push("signal.sourceUrl 缺失（no source, no signal）");
    if (!raw?.evidence) problems.push("signal.evidence 缺失（no source, no signal）");
    if (raw?.occurredAt && !/^\d{4}-\d{2}-\d{2}$/.test(raw.occurredAt)) {
      problems.push(`signal.occurredAt "${raw.occurredAt}" 不是 YYYY-MM-DD`);
    }

    if (problems.length > 0) {
      failed++;
      console.log(`${label} ✗ ${problems.join(" | ")}`);
    } else {
      const s = record.signal as { type: string; impact: string; confidence: string };
      const c = record.company as { name: string };
      console.log(`${label} ✓ ${c.name} — ${s.type}/${s.impact}/${s.confidence}`);
    }
  });
}

console.log(`\n校验 ${checked} 条，失败 ${failed} 条`);
process.exit(failed > 0 ? 1 : 0);
