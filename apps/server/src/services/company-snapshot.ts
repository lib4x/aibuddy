/**
 * Pre-fetched company 360 snapshot (identity + in-file signals + per-section dossier status)
 * rendered as a message block. The company-intel coach injects it as a HIDDEN part in the seed
 * message so the agent reasons over real context from turn one — no first-turn workbench_get_company.
 * Parallel to career's `career-snapshot.ts` (different domain, same idea).
 */
import type { CompanyDetail, DossierSection } from "@aibuddy/common";

/** Signal type → short human label for the snapshot line. */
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

export function buildCompanyIntelSnapshot(detail: CompanyDetail): string {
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
      .join(" · ") || "(Tier-A 多为空,待补齐)";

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
    `## 公司「${c.name}」当前档案快照`,
    `身份:${facts}`,
    `简介:${c.description || "(空,待补)"}`,
    "",
    `### 在库信号(${signals.length} 条)`,
    sigLines,
    "",
    "### Dossier 各 section 状态(confirmed=已填勿覆盖;public_exhausted=公网已尽,转招聘站/人工;pending=未采集)",
    statusLine,
  ].join("\n");
}
