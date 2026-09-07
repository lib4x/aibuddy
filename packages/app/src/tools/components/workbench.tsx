"use client";

import type { ReactNode } from "react";
import type { TFunction } from "i18next";
import { Briefcase, Building2, NotebookText, Radar, Sparkles } from "lucide-react";
import { useTranslation } from "react-i18next";

import {
  opportunityPriority,
  scoreOpportunity,
  SIGNAL_IMPACT_STRENGTH,
  type CompanyDetail,
  type Confidence,
  type FindCompanyQuery,
  type JobPosting,
  type RecordSignalInput,
  type SaveCompanyResearchInput,
  type SaveDossierSectionInput,
  type Signal,
  type SignalType,
  type ToolComponentProps,
  type UpsertCompanyInput,
} from "@aibuddy/common";

import { cn, getToolStatus } from "@/lib/utils";
import { buildVerbWithTarget } from "@/components/ai-elements/tool-compact-row";
import { ToolErrorEmpty } from "@/components/ai-elements/tool-view";
import { CollapsibleToolLine } from "@/tools/components/collapsible-tool-line";
import { Dash, EmptyBlock, ExhaustedTag, SkeletonLines } from "@/tools/components/tool-placeholder";

/**
 * The seven `workbench_*` tool cards — ALL on the shared `CollapsibleToolLine` shell
 * (the T2 pattern the whole app uses: a borderless one-line OVERVIEW in the stream —
 * `icon · verb · target · result/status ›` — that expands INLINE on click into a
 * purpose-built detail body). Same lane as web-search / memory / fs / matching.
 *
 *   Overview line (collapsed): carries the verb, target, and a scannable result/status
 *     (建新档 / 待复核 / 生成商机 / 1 条信号 / 9 个 · 40–72万) so the stream reads without expanding.
 *   Detail (expanded): where the design lives — the signal atom → opportunity ring,
 *     the 360 mini-dashboard, the intel brief, salary bars, candidate cards, identity grid.
 *
 * Reads render what the agent FETCHED (verify accuracy); writes render what it WROTE
 * (rich payload on `part.input`; output is a small id/status echo). Height is uniform —
 * every body caps at max-h-64 inside CollapsibleToolLine's ScrollAreaShadow. Sparse data
 * fills the SAME slots with shared placeholders (Dash / EmptyBlock / ExhaustedTag /
 * SkeletonLines) so a thin call reads as intentional, not broken.
 */

// ── shared building blocks ──

/**
 * Expanded-detail surface — one SOLID `bg-muted` panel that lifts the whole body off
 * the stream (the register the team roster uses), optionally topped by a header strip
 * (icon tile · title · status). Every workbench tool's detail (and its loading skeleton)
 * sits in this SAME panel so the expanded view reads as one coherent "asset", and a thin
 * call fills the identical slot instead of switching to a barer layout.
 *
 * Emphasis is carried by FILL, never a card frame or a left accent bar: the panel is a
 * flat fill (no outer border → obeys the card-skin rule), category colour rides on dots /
 * tinted soft-fills / the icon tile, and produced values sit in `Inset` (bg-background)
 * wells that float on the panel. Two layers max — panel (ground) → inset (raised).
 */
function Body({ header, children }: { header?: ReactNode; children: ReactNode }) {
  return (
    <div className="bg-muted overflow-hidden rounded-md">
      {header ? <div className="border-border/50 flex items-center gap-2.5 border-b px-3 py-2">{header}</div> : null}
      <div className="px-3 py-2.5">{children}</div>
    </div>
  );
}

/** Category-tinted icon anchor for the header strip — always `rounded-md` (icon-tile rule). */
function Tile({ className, children }: { className?: string; children: ReactNode }) {
  return (
    <span
      className={cn("flex size-7 shrink-0 items-center justify-center rounded-md text-[13px] font-semibold", className)}
    >
      {children}
    </span>
  );
}

/** Recessed white well — where a produced value / quote / row floats above the panel. */
function Inset({ className, children }: { className?: string; children: ReactNode }) {
  return <div className={cn("bg-background rounded-md", className)}>{children}</div>;
}

/** Section label with a leading colour dot (structural marker; NOT a left bar). */
function Sec({ children, dot = "bg-muted-foreground/40" }: { children: ReactNode; dot?: string }) {
  return (
    <div className="text-muted-foreground text-2xs mt-3 mb-1.5 flex items-center gap-1.5 font-bold tracking-wide uppercase first:mt-0">
      <span className={cn("size-1.5 shrink-0 rounded-full", dot)} />
      {children}
    </div>
  );
}

function Bullets({ items, dot = "bg-muted-foreground" }: { items: string[]; dot?: string }) {
  return (
    <ul className="flex flex-col gap-1.5">
      {items.map((s, i) => (
        <li key={i} className="text-foreground/90 flex gap-2 text-xs leading-relaxed">
          <span className={`mt-1.5 size-1 shrink-0 rounded-full ${dot}`} />
          <span className="min-w-0">{s}</span>
        </li>
      ))}
    </ul>
  );
}

// Signal classification colours — categorical (not good/bad), aligned with the radar
// pages' `sig-*` theme tokens so a signal reads the same colour in chat and on the page.
const SIG_BADGE: Record<SignalType, string> = {
  fin: "text-sig-fin bg-sig-fin/10",
  hire: "text-sig-hire bg-sig-hire/10",
  exec: "text-sig-exec bg-sig-exec/10",
  biz: "text-muted-foreground bg-muted-foreground/10",
  bid: "text-sig-bid bg-sig-bid/10",
  risk: "text-sig-risk bg-sig-risk/10",
  brand: "text-muted-foreground bg-muted-foreground/10",
};
const SIG_DOT: Record<SignalType, string> = {
  fin: "bg-sig-fin",
  hire: "bg-sig-hire",
  exec: "bg-sig-exec",
  biz: "bg-muted-foreground",
  bid: "bg-sig-bid",
  risk: "bg-sig-risk",
  brand: "bg-muted-foreground",
};
// Soft category fill for the evidence quote — colour via a tinted well, never a left bar.
const SIG_SOFT: Record<SignalType, string> = {
  fin: "bg-sig-fin/10",
  hire: "bg-sig-hire/10",
  exec: "bg-sig-exec/10",
  biz: "bg-muted-foreground/10",
  bid: "bg-sig-bid/10",
  risk: "bg-sig-risk/10",
  brand: "bg-muted-foreground/10",
};
const SIG_FALLBACK: Record<SignalType, string> = {
  fin: "融资",
  hire: "招聘激增",
  exec: "高管变动",
  biz: "新业务",
  bid: "招投标",
  risk: "裁员/舆情",
  brand: "雇主品牌",
};

function sigLabel(t: TFunction, type: SignalType): string {
  return t(`tools.workbench.sig.${type}`, { defaultValue: SIG_FALLBACK[type] });
}

/** Confidence three-bar meter (low/mid/high), green only at high — mirrors the radar. */
function ConfBars({ level }: { level: Confidence }) {
  const on = level === "high" ? 3 : level === "medium" ? 2 : 1;
  const fill = level === "high" ? "bg-success" : "bg-muted-foreground";
  return (
    <span className="inline-flex items-end gap-[2px] align-middle">
      {[4, 7, 10].map((h, i) => (
        <span
          key={i}
          className={cn("w-[3px] rounded-[1px]", i < on ? fill : "bg-muted-foreground/20")}
          style={{ height: `${h}px` }}
        />
      ))}
    </span>
  );
}

function confLabel(t: TFunction, level: Confidence): string {
  return t(`tools.workbench.conf.${level}`, {
    defaultValue: level === "high" ? "可信度高" : level === "medium" ? "可信度中" : "可信度低",
  });
}

/** Priority band label + tone for a composite opportunity score. Score is a priority
 *  scale, not a good/bad polarity, so the accent (P0) / neutral (P1/P2) — never semantic. */
function priorityLabel(t: TFunction, score: number): string {
  const p = opportunityPriority(score);
  return t(`tools.workbench.prio.${p}`, {
    defaultValue: p === "P0" ? "立即跟进" : p === "P1" ? "尽快跟进" : "待观察",
  });
}
function scoreTone(score: number): string {
  const p = opportunityPriority(score);
  return p === "P0" ? "text-primary" : p === "P1" ? "text-foreground" : "text-muted-foreground";
}

/**
 * Progress ring (score / completeness). Theme-safe: the arc inherits the wrapper's
 * `text-*` via currentColor; the track sets its own muted colour on the element.
 */
function Ring({ value, size = 44, tone, center }: { value: number; size?: number; tone: string; center: ReactNode }) {
  const r = size === 44 ? 16 : 15;
  const c = 2 * Math.PI * r;
  const offset = c * (1 - Math.max(0, Math.min(100, value)) / 100);
  const cxy = size / 2;
  return (
    <span
      className={cn("relative inline-flex shrink-0 items-center justify-center", tone)}
      style={{ width: size, height: size }}
    >
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="-rotate-90">
        <circle
          cx={cxy}
          cy={cxy}
          r={r}
          fill="none"
          strokeWidth="4"
          stroke="currentColor"
          className="text-muted-foreground/15"
        />
        <circle
          cx={cxy}
          cy={cxy}
          r={r}
          fill="none"
          strokeWidth="4"
          strokeLinecap="round"
          stroke="currentColor"
          strokeDasharray={c}
          strokeDashoffset={offset}
        />
      </svg>
      <span className="absolute">{center}</span>
    </span>
  );
}

// ══════════════ READS (fetch → verify) ══════════════

// ── workbench_find_company (dedupe lookup → candidates the agent adjudicates) ──

interface Candidate {
  id: string;
  name: string;
  unifiedSocialCreditCode?: string | null;
  domain?: string | null;
  city?: string;
  industry?: string;
  status?: string;
}

function CandidateRow({ c }: { c: Candidate }) {
  const meta = [c.industry, c.city, c.domain, c.status].filter(Boolean).join(" · ");
  return (
    <div className="bg-background flex items-center gap-2.5 rounded-md px-2.5 py-1.5">
      <span className="bg-muted-foreground/10 text-muted-foreground text-2xs flex size-6 shrink-0 items-center justify-center rounded-sm font-semibold">
        {c.name.slice(0, 1)}
      </span>
      <div className="min-w-0">
        <div className="text-foreground truncate text-xs font-medium">{c.name}</div>
        {meta ? <div className="text-muted-foreground text-2xs truncate">{meta}</div> : null}
      </div>
    </div>
  );
}

export const WorkbenchFindCompanyComponent = ({ part }: ToolComponentProps<{ candidates?: Candidate[] }>) => {
  const { t } = useTranslation("common");
  const { isPending } = getToolStatus(part);
  const input = (part.input ?? {}) as Partial<FindCompanyQuery>;
  const output = part.output as { candidates?: Candidate[] } | undefined;
  const candidates = output?.candidates;
  const target = input.name ?? input.domain ?? input.creditCode;

  const verb = t("tools.workbench.find_company", { defaultValue: "查找公司" });
  const primary =
    isPending && !target
      ? t("tools.workbench.finding", { defaultValue: "查找中…" })
      : buildVerbWithTarget(verb, target);
  const secondary = candidates
    ? candidates.length === 0
      ? t("tools.workbench.willCreate", { defaultValue: "无候选 · 将新建" })
      : t("tools.workbench.candidateCount", { count: candidates.length, defaultValue: `${candidates.length} 个候选` })
    : undefined;

  const queryChips: [string, string][] = [
    input.name ? ["name", input.name] : null,
    input.domain ? ["domain", input.domain] : null,
    input.creditCode ? ["credit", input.creditCode] : null,
  ].filter((x): x is [string, string] => x !== null);

  const body =
    part.state === "output-error" ? (
      <ToolErrorEmpty part={part} title={t("tools.workbench.readFailed", { defaultValue: "查找失败" })} />
    ) : candidates ? (
      <Body>
        {queryChips.length > 0 ? (
          <>
            <Sec>{t("tools.workbench.queryKeys", { defaultValue: "查询键" })}</Sec>
            <div className="flex flex-wrap gap-1.5">
              {queryChips.map(([k, v]) => (
                <span key={k} className="bg-background text-foreground/80 text-2xs rounded-sm px-2 py-0.5">
                  <span className="text-muted-foreground">{k} </span>
                  {v}
                </span>
              ))}
            </div>
          </>
        ) : null}
        <Sec>
          {t("tools.workbench.candidatesLabel", { defaultValue: "候选" })}{" "}
          <span className="text-muted-foreground/60">{candidates.length}</span>
        </Sec>
        {candidates.length === 0 ? (
          <EmptyBlock icon={<Radar className="size-3.5" />}>
            {t("tools.workbench.noCandidates", { defaultValue: "未命中现有公司 —— 将新建" })}
          </EmptyBlock>
        ) : (
          <div className="flex flex-col gap-1.5">
            {candidates.map((c) => (
              <CandidateRow key={c.id} c={c} />
            ))}
          </div>
        )}
      </Body>
    ) : isPending ? (
      <Body>
        <SkeletonLines lines={2} />
      </Body>
    ) : undefined;

  return (
    <CollapsibleToolLine part={part} icon={<Radar className="size-3.5" />} primary={primary} secondary={secondary}>
      {body}
    </CollapsibleToolLine>
  );
};

// ── workbench_get_company (read the 360 — expands into a mini-dashboard) ──

const DOSSIER_SECTIONS = ["insight", "pitch", "org", "hiring", "reputation"] as const;
const DOSSIER_SECTION_FALLBACK: Record<(typeof DOSSIER_SECTIONS)[number], string> = {
  insight: "商机结论",
  pitch: "开场白",
  org: "组织",
  hiring: "招聘",
  reputation: "口碑",
};

export const WorkbenchCompanyReadComponent = ({ part }: ToolComponentProps<CompanyDetail>) => {
  const { t } = useTranslation("common");
  const { isPending } = getToolStatus(part);
  const detail = part.output as CompanyDetail | undefined;
  const company = detail?.company;

  const verb = t("tools.workbench.readCompany", { defaultValue: "读取公司360" });
  const primary =
    isPending && !company
      ? t("tools.workbench.reading", { defaultValue: "读取中…" })
      : buildVerbWithTarget(verb, company?.name);
  const secondary = detail
    ? t("tools.workbench.signalCount", {
        count: detail.signals.length,
        defaultValue: `${detail.signals.length} 条信号`,
      })
    : undefined;

  const sectionStatus = detail?.dossier?.sectionStatus;
  const doneCount = sectionStatus ? DOSSIER_SECTIONS.filter((s) => sectionStatus[s] === "confirmed").length : 0;
  const pct = Math.round((doneCount / DOSSIER_SECTIONS.length) * 100);

  const body =
    part.state === "output-error" ? (
      <ToolErrorEmpty part={part} title={t("tools.workbench.readFailed", { defaultValue: "读取失败" })} />
    ) : company ? (
      <Body
        header={
          <>
            <Tile className="bg-primary/10 text-primary">{company.name.slice(0, 1)}</Tile>
            <div className="min-w-0 flex-1">
              <div className="text-foreground truncate text-[13px] font-semibold">{company.name}</div>
              <div className="text-muted-foreground text-2xs mt-0.5 truncate">
                {[
                  company.industry,
                  company.stage,
                  company.district ? `${company.city}·${company.district}` : company.city,
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </div>
            </div>
          </>
        }
      >
        {/* 补充身份事实(规模 / 投资方)—— 头部已带行业/阶段/城市 */}
        {company.headcount != null || company.investors.length > 0 ? (
          <div className="mb-0.5 flex flex-wrap gap-1.5">
            {(
              [
                company.headcount != null ? t("tools.workbench.headcount", { n: company.headcount }) : null,
                company.investors.length > 0 ? company.investors.join(" / ") : null,
              ].filter(Boolean) as string[]
            ).map((f, i) => (
              <span key={i} className="bg-background text-muted-foreground text-2xs rounded-full px-2 py-0.5">
                {f}
              </span>
            ))}
          </div>
        ) : null}

        <div className="grid grid-cols-1 gap-x-5 gap-y-2.5 sm:grid-cols-[1.15fr_1fr]">
          {/* 在库信号 —— 每条一格白底 well,类别色靠圆点 */}
          <div>
            <Sec dot="bg-primary">
              {t("tools.workbench.signals", { defaultValue: "在库信号" })}{" "}
              {detail ? <span className="text-muted-foreground/60">{detail.signals.length}</span> : null}
            </Sec>
            {detail && detail.signals.length > 0 ? (
              <div className="flex flex-col gap-1">
                {detail.signals.map((s: Signal) => (
                  <Inset key={s.id} className="flex items-center gap-2 px-2.5 py-1.5 text-xs">
                    <span className={`size-2 shrink-0 rounded-full ${SIG_DOT[s.type] ?? "bg-muted-foreground"}`} />
                    <span className="text-foreground min-w-0 flex-1 truncate font-medium">{s.title}</span>
                    <span className="text-muted-foreground/70 text-2xs shrink-0">{s.provenance.source}</span>
                  </Inset>
                ))}
              </div>
            ) : (
              <EmptyBlock>{t("tools.workbench.noSignals", { defaultValue: "暂无在库信号" })}</EmptyBlock>
            )}
          </div>

          {/* 360 补全度 —— 永远显示;没 dossier = 0% + 全部待补,整体一格白底 well */}
          <div>
            <Sec dot="bg-primary">{t("tools.workbench.coverage", { defaultValue: "360 补全度" })}</Sec>
            <Inset className="px-3 py-2.5">
              <div className="mb-2.5 flex items-center gap-3">
                <Ring
                  value={pct}
                  size={38}
                  tone={pct > 0 ? "text-primary" : "text-muted-foreground/50"}
                  center={<span className="text-foreground text-xs font-bold tabular-nums">{pct}%</span>}
                />
                <span className="text-muted-foreground text-2xs leading-snug">
                  {t("tools.workbench.coverageNote", {
                    done: doneCount,
                    total: DOSSIER_SECTIONS.length,
                    defaultValue: `${DOSSIER_SECTIONS.length} 段中 ${doneCount} 段已补`,
                  })}
                </span>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {DOSSIER_SECTIONS.map((sec) => {
                  const done = (sectionStatus ?? {})[sec] === "confirmed";
                  const label = t(`tools.workbench.section.${sec}`, { defaultValue: DOSSIER_SECTION_FALLBACK[sec] });
                  return (
                    <span
                      key={sec}
                      className={
                        done
                          ? "text-success bg-success/10 text-2xs rounded-full px-2 py-0.5 font-medium"
                          : "text-muted-foreground bg-muted-foreground/10 text-2xs rounded-full px-2 py-0.5"
                      }
                    >
                      {done ? `${label} ✓` : label}
                    </span>
                  );
                })}
              </div>
            </Inset>
          </div>
        </div>
      </Body>
    ) : isPending ? (
      <Body>
        <SkeletonLines lines={2} />
      </Body>
    ) : undefined;

  return (
    <CollapsibleToolLine part={part} icon={<Building2 className="size-3.5" />} primary={primary} secondary={secondary}>
      {body}
    </CollapsibleToolLine>
  );
};

// ── workbench_list_jobs (open postings — the coach derives salary from them) ──

export const WorkbenchListJobsComponent = ({ part }: ToolComponentProps<JobPosting[]>) => {
  const { t } = useTranslation("common");
  const { isPending } = getToolStatus(part);
  const jobs = part.output as JobPosting[] | undefined;

  const salaries = (jobs ?? []).map((j) => j.salary).filter((s): s is NonNullable<JobPosting["salary"]> => Boolean(s));
  const range =
    salaries.length > 0
      ? `${Math.min(...salaries.map((s) => s.min))}–${Math.max(...salaries.map((s) => s.max))}万`
      : null;

  const verb = t("tools.workbench.listJobs", { defaultValue: "读取在招职位" });
  const primary = isPending && !jobs ? t("tools.workbench.reading", { defaultValue: "读取中…" }) : verb;
  const secondary = jobs
    ? [t("tools.workbench.jobCount", { count: jobs.length, defaultValue: `${jobs.length} 个` }), range]
        .filter(Boolean)
        .join(" · ")
    : undefined;

  const body =
    part.state === "output-error" ? (
      <ToolErrorEmpty part={part} title={t("tools.workbench.readFailed", { defaultValue: "读取失败" })} />
    ) : jobs ? (
      <Body>
        {jobs.length > 0 ? (
          <div className="flex flex-col">
            {jobs.map((j) => (
              <div
                key={j.id}
                className="border-border/40 flex items-baseline gap-2 border-b py-1.5 text-xs last:border-b-0"
              >
                <span className="text-foreground min-w-0 flex-1 truncate font-medium">{j.title}</span>
                <span className="text-muted-foreground text-2xs shrink-0">
                  {[j.district ? `${j.city}·${j.district}` : j.city, j.seniority].filter(Boolean).join(" · ")}
                </span>
                {j.salary ? (
                  <span className="text-primary shrink-0 font-semibold tabular-nums">
                    {j.salary.min}–{j.salary.max}万
                  </span>
                ) : (
                  <span className="shrink-0">
                    <Dash />
                  </span>
                )}
              </div>
            ))}
          </div>
        ) : (
          <EmptyBlock>{t("tools.workbench.noJobs", { defaultValue: "暂无在招职位" })}</EmptyBlock>
        )}
      </Body>
    ) : isPending ? (
      <Body>
        <SkeletonLines lines={2} />
      </Body>
    ) : undefined;

  return (
    <CollapsibleToolLine part={part} icon={<Briefcase className="size-3.5" />} primary={primary} secondary={secondary}>
      {body}
    </CollapsibleToolLine>
  );
};

// ══════════════ WRITES (what the agent wrote — a reviewable receipt) ══════════════

// ── workbench_upsert_company (create / update Tier-A identity) ──

const DATA_STATUS_FALLBACK: Record<string, string> = {
  needs_review: "待复核",
  confirmed: "已确认",
  enriching: "富化中",
  public_exhausted: "公网已尽",
  pending: "待采集",
};
const FIELD_FALLBACK: Record<string, string> = {
  industry: "行业",
  stage: "阶段",
  city: "城市",
  headcount: "规模",
  founded: "成立",
  domain: "域名",
  credit: "信用码",
  investors: "投资方",
};

export const WorkbenchUpsertCompanyComponent = ({ part }: ToolComponentProps<{ status?: string }>) => {
  const { t } = useTranslation("common");
  const { isPending } = getToolStatus(part);
  const input = (part.input ?? {}) as Partial<UpsertCompanyInput>;
  const output = part.output as { status?: string } | undefined;
  const isUpdate = Boolean(input.id);

  const verb = t(isUpdate ? "tools.workbench.update_company" : "tools.workbench.create_company", {
    defaultValue: isUpdate ? "更新公司档案" : "建立公司档案",
  });
  const primary =
    isPending && !input.name
      ? t("tools.workbench.writing", { defaultValue: "写入中…" })
      : buildVerbWithTarget(verb, input.name);
  const status = output?.status;
  const secondary = status
    ? t(`tools.workbench.dataStatus.${status}`, { defaultValue: DATA_STATUS_FALLBACK[status] ?? status })
    : undefined;
  const secondaryColor = status === "needs_review" ? "text-warning" : undefined;

  const allRows: ([string, ReactNode] | null)[] = [
    input.industry ? ["industry", input.industry] : null,
    input.stage ? ["stage", input.stage] : null,
    input.city ? ["city", input.district ? `${input.city}·${input.district}` : input.city] : null,
    input.headcount != null
      ? ["headcount", t("tools.workbench.headcount", { n: input.headcount, defaultValue: `${input.headcount} 人` })]
      : null,
    input.foundedYear != null ? ["founded", String(input.foundedYear)] : null,
    input.domain ? ["domain", input.domain] : null,
    input.unifiedSocialCreditCode ? ["credit", input.unifiedSocialCreditCode] : null,
    input.investors && input.investors.length > 0 ? ["investors", input.investors.join(" / ")] : null,
  ];
  const rows = allRows.filter((x): x is [string, ReactNode] => x !== null);

  const body =
    part.state === "output-error" ? (
      <ToolErrorEmpty part={part} title={t("tools.workbench.saveFailed", { defaultValue: "写入失败" })} />
    ) : input.name || isPending ? (
      <Body>
        {rows.length > 0 ? (
          <div className="grid grid-cols-1 gap-x-5 gap-y-1 sm:grid-cols-2">
            {rows.map(([k, v]) => (
              <div key={k} className="flex gap-2 text-xs">
                <span className="text-muted-foreground w-12 shrink-0">
                  {t(`tools.workbench.field.${k}`, { defaultValue: FIELD_FALLBACK[k] ?? k })}
                </span>
                <span className="text-foreground min-w-0 break-words">{v}</span>
              </div>
            ))}
          </div>
        ) : (
          <EmptyBlock>{t("tools.workbench.nameOnly", { defaultValue: "仅写入名称 · 其余字段未提供" })}</EmptyBlock>
        )}
        <div className="text-muted-foreground/70 text-2xs mt-2.5">
          {isUpdate
            ? t("tools.workbench.updatedFields", { defaultValue: "更新既有档案的字段" })
            : t("tools.workbench.createdEntity", { defaultValue: "新建主体 · 待人工确认实体" })}
        </div>
      </Body>
    ) : undefined;

  return (
    <CollapsibleToolLine
      part={part}
      icon={<Building2 className="size-3.5" />}
      primary={primary}
      secondary={secondary}
      secondaryColor={secondaryColor}
    >
      {body}
    </CollapsibleToolLine>
  );
};

// ── workbench_record_signal (attach signal → auto-spawn opportunity + rescore) ──
// The heart of the loop. Detail = the signal atom (from input) → the outcome (spawned
// opportunity + its score, or "already exists" when deduped). The score is recomputed
// here from `impact` with the SAME shared function + weights the server used at ingestion.

/** Header strip for a signal: category tile · title + meta · category pill. */
function SignalHeader({ input, t }: { input: Partial<RecordSignalInput>; t: TFunction }) {
  const type = input.type;
  return (
    <>
      <Tile className={type ? SIG_BADGE[type] : "bg-muted-foreground/10 text-muted-foreground"}>
        <Radar className="size-3.5" />
      </Tile>
      <div className="min-w-0 flex-1">
        {input.title ? (
          <div className="text-foreground truncate text-[13px] leading-snug font-semibold">{input.title}</div>
        ) : (
          <SkeletonLines lines={1} />
        )}
        <div className="text-muted-foreground text-2xs mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5">
          <span>
            {t("tools.workbench.occurred", { defaultValue: "发生" })} {input.occurredAt ?? <Dash />}
          </span>
          {input.source ? <span>· {input.source}</span> : null}
          {input.confidence ? (
            <span className="inline-flex items-center gap-1">
              · <ConfBars level={input.confidence} /> {confLabel(t, input.confidence)}
            </span>
          ) : null}
        </div>
      </div>
      {type ? (
        <span
          className={cn(
            "text-2xs inline-flex h-5 shrink-0 items-center gap-1.5 rounded-full px-2 font-semibold",
            SIG_BADGE[type],
          )}
        >
          {sigLabel(t, type)}
        </span>
      ) : null}
    </>
  );
}

export const WorkbenchRecordSignalComponent = ({ part }: ToolComponentProps<{ deduped?: boolean }>) => {
  const { t } = useTranslation("common");
  const { isPending } = getToolStatus(part);
  const input = (part.input ?? {}) as Partial<RecordSignalInput>;
  const output = part.output as { deduped?: boolean } | undefined;
  const deduped = output?.deduped ?? false;
  const impact = input.impact;
  const isReverse = impact === "reverse";
  const score =
    !deduped && impact != null
      ? scoreOpportunity({ signalStrength: SIGNAL_IMPACT_STRENGTH[impact], freshness: 100, fit: 0, fitPending: true })
      : null;

  const verb = t("tools.workbench.record_signal", { defaultValue: "归档市场信号" });
  const primary =
    isPending && !input.title
      ? t("tools.workbench.recording", { defaultValue: "归档中…" })
      : buildVerbWithTarget(verb, input.title);
  const secondary = output
    ? deduped
      ? t("tools.workbench.deduped", { defaultValue: "已存在" })
      : isReverse
        ? t("tools.workbench.talentSupply", { defaultValue: "人才供给" })
        : t("tools.workbench.spawned", { defaultValue: "生成商机" })
    : undefined;
  const secondaryColor = output && !deduped && !isReverse ? "text-primary" : undefined;

  const body =
    part.state === "output-error" ? (
      <ToolErrorEmpty part={part} title={t("tools.workbench.saveFailed", { defaultValue: "归档失败" })} />
    ) : input.title || isPending ? (
      <Body header={<SignalHeader input={input} t={t} />}>
        {/* 原文摘录 —— 类别软底 well 承载,不用左竖条 */}
        {input.evidence ? (
          <div
            className={cn(
              "text-foreground/75 text-2xs rounded-sm px-2.5 py-1.5 leading-relaxed",
              input.type ? SIG_SOFT[input.type] : "bg-background",
            )}
          >
            「{input.evidence}」
          </div>
        ) : (
          <div className="text-muted-foreground/60 text-2xs">
            {t("tools.workbench.noExcerpt", { defaultValue: "无原文摘录" })}
          </div>
        )}
        {output ? (
          deduped ? (
            <div className="mt-2.5">
              <EmptyBlock>{t("tools.workbench.dedupedNote", { defaultValue: "该信号已存在，已跳过归档" })}</EmptyBlock>
            </div>
          ) : (
            <>
              <Sec dot="bg-primary">{t("tools.workbench.outcome", { defaultValue: "自动产出" })}</Sec>
              <Inset className="flex items-center gap-3 px-3 py-2.5">
                {score != null ? (
                  <Ring
                    value={score}
                    tone={scoreTone(score)}
                    center={<span className="text-sm font-bold tabular-nums">{score}</span>}
                  />
                ) : null}
                <div className="min-w-0 flex-1">
                  <div
                    className={cn("text-[13px] font-semibold", score != null ? scoreTone(score) : "text-foreground")}
                  >
                    {isReverse
                      ? t("tools.workbench.talentSupplyLong", { defaultValue: "反向信号 · 人才供给" })
                      : score != null
                        ? priorityLabel(t, score)
                        : t("tools.workbench.newOpp", { defaultValue: "新商机" })}
                  </div>
                  <div className="mt-1 flex flex-wrap items-center gap-1">
                    {input.impliedRoles && input.impliedRoles.length > 0 ? (
                      input.impliedRoles.map((r, i) => (
                        <span
                          key={i}
                          className="bg-muted text-muted-foreground text-2xs rounded-sm px-1.5 py-0.5 font-medium"
                        >
                          {r}
                        </span>
                      ))
                    ) : (
                      <span className="text-muted-foreground text-2xs">
                        {t("tools.workbench.impliedRoles", { defaultValue: "隐含岗位" })}: <Dash />
                      </span>
                    )}
                  </div>
                </div>
              </Inset>
            </>
          )
        ) : isPending ? (
          <div className="mt-2.5">
            <SkeletonLines lines={1} />
          </div>
        ) : null}
      </Body>
    ) : undefined;

  return (
    <CollapsibleToolLine
      part={part}
      icon={<Radar className="size-3.5" />}
      primary={primary}
      secondary={secondary}
      secondaryColor={secondaryColor}
    >
      {body}
    </CollapsibleToolLine>
  );
};

// ── workbench_save_research (public synthesis: insight / pitch / culture) ──
// Rich payload rides `part.input` (what the agent wrote); output is a status echo.

export const WorkbenchSaveResearchComponent = ({ part }: ToolComponentProps) => {
  const { t } = useTranslation("common");
  const { isPending } = getToolStatus(part);
  const m = (part.input ?? {}) as Partial<SaveCompanyResearchInput>;

  const verb = t("tools.workbench.save_research", { defaultValue: "综合商机情报" });
  const primary = isPending && !m.insight && !m.pitch ? t("tools.workbench.synth", { defaultValue: "综合中…" }) : verb;
  const secondary = m.insight?.verdict || undefined;

  const hasContent = Boolean(m.insight || m.pitch || m.culture?.length || m.exhaustedSections?.length);

  const body =
    part.state === "output-error" ? (
      <ToolErrorEmpty part={part} title={t("tools.workbench.saveFailed", { defaultValue: "写入失败" })} />
    ) : hasContent ? (
      <Body>
        {m.insight?.verdict ? (
          <>
            <Sec dot="bg-primary">{t("tools.workbench.insight", { defaultValue: "商机结论" })}</Sec>
            <div className="text-foreground text-sm font-medium">{m.insight.verdict}</div>
            {m.insight.reasons?.length ? (
              <div className="mt-1.5">
                <Bullets items={m.insight.reasons} dot="bg-primary" />
              </div>
            ) : null}
            {m.insight.suggestedAction ? (
              <div className="text-muted-foreground mt-1.5 text-xs">→ {m.insight.suggestedAction}</div>
            ) : null}
          </>
        ) : null}
        {m.pitch?.opener ? (
          <>
            <Sec dot="bg-success">{t("tools.workbench.pitch", { defaultValue: "开场白" })}</Sec>
            <Inset className="text-foreground/90 px-2.5 py-1.5 text-xs leading-relaxed">{m.pitch.opener}</Inset>
            {m.pitch.attractions?.length ? (
              <div className="mt-1.5">
                <Bullets items={m.pitch.attractions} dot="bg-success" />
              </div>
            ) : null}
            {m.pitch.risks?.length ? (
              <div className="mt-1.5">
                <Bullets items={m.pitch.risks} dot="bg-destructive" />
              </div>
            ) : null}
          </>
        ) : null}
        {m.culture?.length ? (
          <>
            <Sec>{t("tools.workbench.culture", { defaultValue: "文化" })}</Sec>
            <div className="flex flex-col gap-1.5">
              {m.culture.map((c, i) => (
                <div key={i} className="text-xs">
                  <span className="text-foreground font-medium">{c.dimension}</span>
                  <span className="text-muted-foreground"> — {c.assessment}</span>
                </div>
              ))}
            </div>
          </>
        ) : null}
        {m.exhaustedSections?.length ? (
          <>
            <Sec>{t("tools.workbench.exhausted", { defaultValue: "公网已尽" })}</Sec>
            <div className="flex flex-wrap gap-1.5">
              {m.exhaustedSections.map((s) => (
                <ExhaustedTag key={s}>{s}</ExhaustedTag>
              ))}
            </div>
          </>
        ) : null}
      </Body>
    ) : isPending ? (
      <Body>
        <SkeletonLines lines={2} />
      </Body>
    ) : undefined;

  return (
    <CollapsibleToolLine part={part} icon={<Sparkles className="size-3.5" />} primary={primary} secondary={secondary}>
      {body}
    </CollapsibleToolLine>
  );
};

// ── workbench_save_dossier_section (deep section: org / hiring / reputation) ──

export const WorkbenchSaveDossierComponent = ({ part }: ToolComponentProps) => {
  const { t } = useTranslation("common");
  const { isPending } = getToolStatus(part);
  const m = (part.input ?? {}) as Partial<SaveDossierSectionInput>;

  const verb = t("tools.workbench.save_dossier", { defaultValue: "写入深度档案" });
  const primary = isPending
    ? t("tools.workbench.writing", { defaultValue: "写入中…" })
    : buildVerbWithTarget(verb, m.section);

  const flow = [...(m.inflow ?? []), ...(m.outflow ?? [])];
  const salaryMax = Math.max(1, ...(m.salaryBands ?? []).map((s) => s.high));
  const hasBody = Boolean(
    m.hiringRhythm?.length ||
    m.roleAging?.length ||
    m.salaryBands?.length ||
    m.departments?.length ||
    flow.length ||
    m.risks?.length ||
    m.reviews?.score ||
    m.evidence,
  );

  const body =
    part.state === "output-error" ? (
      <ToolErrorEmpty part={part} title={t("tools.workbench.saveFailed", { defaultValue: "写入失败" })} />
    ) : hasBody ? (
      <Body>
        {m.hiringRhythm?.length ? (
          <>
            <Sec>{t("tools.workbench.rhythm", { defaultValue: "招聘节奏" })}</Sec>
            <div className="flex h-8 items-end gap-1">
              {m.hiringRhythm.map((v, i) => {
                const max = Math.max(1, ...(m.hiringRhythm ?? []));
                return (
                  <span
                    key={i}
                    className={cn(
                      "flex-1 rounded-[2px]",
                      i === (m.hiringRhythm?.length ?? 0) - 1 ? "bg-foreground" : "bg-muted-foreground/40",
                    )}
                    style={{ height: `${Math.max(10, (v / max) * 100)}%` }}
                  />
                );
              })}
            </div>
          </>
        ) : null}
        {m.roleAging?.length ? (
          <>
            <Sec>{t("tools.workbench.aging", { defaultValue: "岗位停留" })}</Sec>
            <div className="flex flex-col gap-1">
              {m.roleAging.map((r, i) => (
                <div key={i} className="flex items-baseline gap-2 text-xs">
                  <span className="text-foreground min-w-0 flex-1 truncate">{r.role}</span>
                  <span className="text-muted-foreground shrink-0 tabular-nums">
                    {t("tools.workbench.days", { n: r.days, defaultValue: `${r.days}天` })} · {r.status}
                  </span>
                </div>
              ))}
            </div>
          </>
        ) : null}
        {m.salaryBands?.length ? (
          <>
            <Sec>{t("tools.workbench.salary", { defaultValue: "薪酬带宽" })}</Sec>
            <div className="flex flex-col gap-1.5">
              {m.salaryBands.map((s, i) => (
                <div key={i} className="flex items-center gap-2 text-xs">
                  <span className="text-foreground w-20 shrink-0 truncate">{s.band}</span>
                  <span className="bg-muted-foreground/15 h-1.5 flex-1 overflow-hidden rounded-full">
                    <span
                      className="bg-primary block h-full rounded-full"
                      style={{ width: `${(s.high / salaryMax) * 100}%` }}
                    />
                  </span>
                  <span className="text-foreground w-16 shrink-0 text-right font-semibold tabular-nums">
                    {s.low}–{s.high}万
                  </span>
                </div>
              ))}
            </div>
          </>
        ) : null}
        {m.departments?.length ? (
          <>
            <Sec>{t("tools.workbench.depts", { defaultValue: "部门构成" })}</Sec>
            <div className="flex flex-col gap-1">
              {m.departments.map((d, i) => (
                <div key={i} className="flex items-baseline gap-2 text-xs">
                  <span className="text-foreground min-w-0 flex-1 truncate">{d.name}</span>
                  <span className="text-muted-foreground shrink-0 tabular-nums">
                    {d.count} {d.delta}
                  </span>
                </div>
              ))}
            </div>
          </>
        ) : null}
        {flow.length ? (
          <>
            <Sec>{t("tools.workbench.flow", { defaultValue: "人才流动" })}</Sec>
            <div className="flex flex-col gap-1">
              {flow.map((f, i) => (
                <div key={i} className="flex items-baseline gap-2 text-xs">
                  <span className="text-foreground min-w-0 flex-1 truncate">{f.company}</span>
                  <span className="text-muted-foreground shrink-0 tabular-nums">{f.count}</span>
                </div>
              ))}
            </div>
          </>
        ) : null}
        {m.risks?.length ? (
          <>
            <Sec dot="bg-destructive">{t("tools.workbench.risks", { defaultValue: "风险" })}</Sec>
            <Bullets items={m.risks.map((r) => `${r.category} · ${r.description}`)} dot="bg-destructive" />
          </>
        ) : null}
        {m.reviews?.score ? (
          <>
            <Sec>{t("tools.workbench.reviews", { defaultValue: "口碑" })}</Sec>
            <div className="text-foreground text-xs">
              {m.reviews.score}
              {m.reviews.trend ? <span className="text-muted-foreground"> · {m.reviews.trend}</span> : null}
            </div>
          </>
        ) : null}
        {m.evidence ? (
          <div className="text-muted-foreground/70 text-2xs mt-3">
            {t("tools.workbench.source", { defaultValue: "来源" })}:{m.evidence}
          </div>
        ) : null}
      </Body>
    ) : isPending ? (
      <Body>
        <SkeletonLines lines={2} />
      </Body>
    ) : undefined;

  return (
    <CollapsibleToolLine part={part} icon={<NotebookText className="size-3.5" />} primary={primary}>
      {body}
    </CollapsibleToolLine>
  );
};
