/**
 * Shared career-context snapshot — serializes the (candidate, job, company) triple the
 * career agents reason over into ONE message block, embedded in the kickoff so the agent
 * has the anchor data UP FRONT: no `matching_get_*` round-trip, and (critically) no
 * clarifying questions because the context is missing.
 *
 * Used by BOTH the one-shot match pass (`career-match-service`) and the interactive coach
 * kickoff (`career-coach-service`) — the coaching skill (`job-coaching-playbook`) documents
 * this exact contract ("起手数据 … 直接读它,勿再调用 matching_get_*"). Ids are omitted:
 * the run is scoped via the scenario bindings and the matching / career_coach tools default
 * their candidateId / jobId to it.
 */
import type { Candidate, Company, JobDetail } from "@aibuddy/common";

/** Compact company 360 block for the kickoff — the basic identity facts the agent needs to angle its advice. */
function companyBlock(company: Company): string {
  const meta = [
    company.stage,
    company.industry,
    company.headcount != null ? `${company.headcount} 人` : null,
    [company.city, company.district].filter(Boolean).join(" · ") || null,
    company.foundedYear != null ? `成立于 ${company.foundedYear}` : null,
    company.investors.length ? `投资方 ${company.investors.join(" / ")}` : null,
  ].filter(Boolean);
  return [
    "## 目标公司 360(起手已读)",
    `${company.name}${meta.length ? ` · ${meta.join(" · ")}` : ""}`,
    company.description ? `简介:${company.description}` : "",
  ]
    .filter(Boolean)
    .join("\n");
}

/**
 * Pre-fetched candidate + job (+ company) snapshot as a message block, so the career agent
 * reasons over it directly instead of asking for it. Ids are omitted — the run is scoped.
 */
export function buildCareerSnapshot(candidate: Candidate, detail: JobDetail): string {
  const { job, company } = detail;
  const exp = candidate.experience
    .slice(0, 6)
    .map((e) => `- ${e.period} ${e.company} · ${e.title}${e.summary ? ` —— ${e.summary}` : ""}`)
    .join("\n");
  const skills = candidate.skills.length ? candidate.skills.map((s) => `${s.name}(${s.level})`).join("、") : "(未评定)";
  const reqs = job.requirements.length
    ? job.requirements.map((r, i) => `${i + 1}. ${r}`).join("\n")
    : "(JD 未列硬性要求)";
  const pay = job.salary ? `${job.salary.min}-${job.salary.max} 万/年` : "(未标薪资)";

  return [
    "## 候选人档案快照(起手已读,勿再调用 matching_get_candidate)",
    `${candidate.name} · ${candidate.headline} · ${candidate.years} 年 · ${candidate.func}`,
    `摘要:${candidate.summary || "(空)"}`,
    `技能:${skills}`,
    "经历:",
    exp || "(无)",
    "",
    "## 目标职位快照(起手已读,勿再调用 matching_get_job)",
    `${job.title} · ${job.department} · ${job.city} · ${pay}`,
    "要求:",
    reqs,
    ...(company ? ["", companyBlock(company)] : []),
  ].join("\n");
}
