import { useState } from "react";
import { Check, Copy, FileSearch } from "lucide-react";
import { useTranslation } from "react-i18next";

import type { CompanyTalentFlow, DossierSectionProvenance, TalentFlow } from "@aibuddy/common";

import { cn } from "@/lib/utils";
import { useRouter } from "@/context/router-context";
import { TBD } from "@/pages/workbench/data";
import type { CompanyVM } from "@/pages/workbench/lib/company-vm";
import { insiderFor } from "@/pages/workbench/resumes-data";

import { FillSlot, type CompanyGap, type FillAgent } from "./fill-slot";
import {
  Card,
  CardTitle,
  CultureCard,
  FilledByBadge,
  HistoryCard,
  NeedInput,
  PeopleCard,
  SectionState,
  TimelineCard,
  TrackBar,
} from "./shared";

/** 概览与洞察 —— 商机结论 + BD 开场白。`companyId`(真实公司)在时空态给「AI 补齐/手动」;`provenance` 显示谁补的。 */
export function VerdictCard({
  co,
  companyId,
  provenance,
}: {
  co: CompanyVM;
  companyId?: string;
  provenance?: DossierSectionProvenance;
}) {
  const { t } = useTranslation("workbench");
  const [copied, setCopied] = useState(false);
  const copyOpener = () => {
    void navigator.clipboard?.writeText(co.opener);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };
  if (co.why.length === 0) {
    return (
      <Card className="mb-4 px-5.5 py-5">
        <div className="mb-3 flex items-center gap-2">
          <span className="text-primary text-xs font-semibold">{t("company.verdict.label")}</span>
          <span className="text-muted-foreground text-xs">{co.confidence}</span>
        </div>
        {companyId ? (
          <FillSlot
            gap={{
              companyId,
              section: "insight",
              shape: "research-object",
              status: co.sectionStatus?.insight,
              fillableBy: ["public-ai", "manual"],
            }}
            label={t("company.verdictEmpty")}
          />
        ) : (
          <NeedInput label={t("company.verdictEmpty")} />
        )}
      </Card>
    );
  }
  return (
    <Card className="mb-4 px-5.5 py-5">
      <div className="flex flex-col gap-6 xl:flex-row xl:items-start">
        <div className="min-w-0 flex-1">
          <div className="mb-2.5 flex items-center gap-2">
            <span className="text-primary text-xs font-semibold">{t("company.verdict.label")}</span>
            <span className="text-muted-foreground text-xs">{co.confidence}</span>
            {provenance ? <FilledByBadge provenance={provenance} /> : null}
          </div>
          <div className="mb-3.5 text-lg leading-normal font-semibold tracking-tight text-pretty">{co.verdict}</div>
          <div className="mb-3.5 flex flex-col gap-2">
            {co.why.map((w) => (
              <div key={w.n} className="flex items-start gap-2.5">
                <span className="bg-muted text-muted-foreground text-2xs mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full font-semibold">
                  {w.n}
                </span>
                <span className="text-muted-foreground text-sm leading-[1.65] text-pretty">{w.text}</span>
              </div>
            ))}
          </div>
          <div className="bg-background border-muted flex items-start gap-2.5 rounded-md border px-3.5 py-3">
            <span className="text-muted-foreground shrink-0 pt-px text-xs">{t("company.verdict.action")}</span>
            <span className="text-foreground text-sm leading-relaxed text-pretty">{co.action}</span>
          </div>
        </div>

        <div className="border-muted w-full shrink-0 border-t pt-5 xl:w-[400px] xl:border-t-0 xl:border-l xl:pt-0 xl:pl-6">
          <div className="mb-2 flex items-center justify-between">
            <span className="text-xs font-semibold">{t("company.verdict.opener")}</span>
            <button
              type="button"
              onClick={copyOpener}
              className="text-primary inline-flex cursor-pointer items-center gap-1 border-none bg-transparent p-0 text-xs"
            >
              {copied ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
              {copied
                ? t("company.rail.copied", { defaultValue: "已复制" })
                : t("company.rail.copy", { defaultValue: "复制" })}
            </button>
          </div>
          <div className="text-muted-foreground bg-background border-muted mb-3.5 rounded-md border px-3.5 py-3 text-sm leading-relaxed text-pretty">
            {co.opener}
          </div>
          <div className="flex flex-col gap-3.5">
            <div>
              <div className="text-muted-foreground mb-1.5 text-xs">{t("company.verdict.attract")}</div>
              <div className="flex flex-col gap-[5px]">
                {co.attract.map((a) => (
                  <div key={a} className="text-foreground text-xs leading-snug text-pretty">
                    {a}
                  </div>
                ))}
              </div>
            </div>
            <div>
              <div className="text-muted-foreground mb-1.5 text-xs">{t("company.verdict.warn")}</div>
              <div className="flex flex-col gap-[5px]">
                {co.pitchRisk.map((a) => (
                  <div key={a} className="text-warning text-xs leading-snug text-pretty">
                    {a}
                  </div>
                ))}
              </div>
            </div>

            {/* 该打的人 —— 快速联系人参考(完整决策链在「内部人」tab);名字/职务单行截断 */}
            {co.peopleTouch.length > 0 ? (
              <div>
                <div className="text-muted-foreground mb-1.5 text-xs">
                  {t("company.rail.contact", { defaultValue: "该打的人" })}
                </div>
                <div className="flex flex-col gap-2">
                  {co.peopleTouch.slice(0, 3).map((p) => (
                    <div key={p.name} className="flex items-center gap-2">
                      <span className="bg-muted text-muted-foreground text-2xs flex size-6 shrink-0 items-center justify-center rounded-md font-semibold">
                        {p.initial}
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <span className="truncate text-xs font-medium">{p.name}</span>
                          <span className={p.tagClass}>{p.tag}</span>
                        </div>
                        <div className="text-muted-foreground text-2xs truncate">{p.role}</div>
                      </div>
                      <span className={cn("text-2xs shrink-0", p.touchClass)}>{p.touch}</span>
                    </div>
                  ))}
                </div>
              </div>
            ) : null}

            {/* 费率基数 —— 薪酬带宽(真实数据);无预估年费则不编造 */}
            {co.salary.length > 0 ? (
              <div>
                <div className="text-muted-foreground mb-1.5 text-xs">
                  {t("company.verdict.feeBase", { defaultValue: "费率基数(薪酬带宽)" })}
                </div>
                <div className="flex flex-col gap-1">
                  {co.salary.slice(0, 3).map((s) => (
                    <div key={s.level} className="flex items-baseline gap-2 text-xs">
                      <span className="text-foreground min-w-0 flex-1 truncate">{s.level}</span>
                      <span className="text-primary shrink-0 font-semibold tabular-nums">{s.theirs}</span>
                    </div>
                  ))}
                </div>
              </div>
            ) : null}
          </div>
        </div>
      </div>
    </Card>
  );
}

/** 概览 · 时间轴优先 */
export function OverviewTimeline({ co }: { co: CompanyVM }) {
  const { t } = useTranslation("workbench");
  return (
    <div className="grid grid-cols-1 items-start gap-4 xl:grid-cols-[3fr_2fr]">
      <TimelineCard co={co} title={t("company.tab.signals")} />
      <div className="flex flex-col gap-4">
        <CultureCard co={co} />
        <PeopleCard co={co} />
      </div>
    </div>
  );
}

/** 信号时间轴标签页 */
export function SignalsTab({ co }: { co: CompanyVM }) {
  const { t } = useTranslation("workbench");
  const { navigate } = useRouter();
  return (
    <div className="grid grid-cols-1 items-start gap-4 xl:grid-cols-[3fr_2fr]">
      <TimelineCard co={co} title={t("company.allSignals")} />
      <div className="flex flex-col gap-4">
        <Card>
          <CardTitle title={t("company.sigMix")} />
          {co.sigMix.length === 0 && <NeedInput />}
          <div className="flex flex-col gap-2.5">
            {co.sigMix.map((s) => (
              <div key={s.label}>
                <div className="mb-[5px] flex items-center gap-2">
                  <span className="text-foreground flex-1 text-xs">{s.label}</span>
                  <span className="text-muted-foreground text-xs">{t("company.count", { count: s.count })}</span>
                </div>
                <TrackBar pct={s.pct} fillClass={s.fillClass} />
              </div>
            ))}
          </div>
        </Card>
        <Card>
          <div className="mb-3 text-sm font-semibold">{t("company.similar")}</div>
          {co.similar.length === 0 && <NeedInput />}
          <div className="flex flex-col gap-2">
            {co.similar.map((s) => (
              <button
                key={s.id}
                type="button"
                onClick={() => navigate(`/workbench/companies/${s.id}`)}
                className="flex w-full cursor-pointer items-center gap-2 border-none bg-transparent py-1.5 text-left"
              >
                <span className="text-foreground flex-1 text-xs">{s.name}</span>
                <span className="text-muted-foreground text-xs">{s.meta}</span>
              </button>
            ))}
          </div>
        </Card>
      </div>
    </div>
  );
}

/** Real 人才流动 edges → FlowList rows (bar width relative to the busiest edge). */
function flowRows(edges: TalentFlow[]): { name: string; value: string; pct: number }[] {
  const max = Math.max(1, ...edges.map((e) => e.count));
  return edges.map((e) => ({ name: e.company, value: String(e.count), pct: Math.round((e.count / max) * 100) }));
}

/** 组织与人才 —— `flow` 为真实简历派生的人才流动(后端公司);`companyId`/`provenance` 在时可补齐 + 显示谁补的。 */
export function OrgTab({
  co,
  flow,
  companyId,
  provenance,
}: {
  co: CompanyVM;
  flow?: CompanyTalentFlow;
  companyId?: string;
  provenance?: DossierSectionProvenance;
}) {
  const { t } = useTranslation("workbench");
  const inflow = flow ? flowRows(flow.inflow) : co.inflow;
  const outflow = flow ? flowRows(flow.outflow) : co.outflow;
  const status = co.sectionStatus?.org;
  // 部门编制:招聘站可抓 → careers-ai + 人工;编制趋势无公开源 → 仅人工(留 NeedInput,表单后续接)。
  const deptGap: CompanyGap | null = companyId
    ? {
        companyId,
        section: "org",
        field: "departments",
        shape: "dept-list",
        status,
        fillableBy: ["careers-ai", "manual"],
      }
    : null;
  return (
    <>
      <SectionState status={status} provenance={provenance} />
      {/* 稿式排布:人数趋势 + 人才流动 并排一行 → 部门构成整行。决策链已并入「洞察」的「该打的人」,此处不再重复。 */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Card>
          <div className="mb-4 flex items-baseline gap-3">
            <span className="text-sm font-semibold">{t("company.org.headcount")}</span>
            <span className="text-muted-foreground text-xs">{co.hcSummary}</span>
          </div>
          {co.headcount.length === 0 ? (
            <NeedInput />
          ) : (
            <div className="flex h-28 items-end gap-3">
              {co.headcount.map((h) => (
                <div key={h.label} className="flex h-full flex-1 flex-col items-center justify-end gap-1.5">
                  <span className="text-muted-foreground text-2xs tabular-nums">{h.value}</span>
                  <span
                    className={cn("block w-full rounded-[4px]", h.isLast ? "bg-foreground" : "bg-muted-foreground/40")}
                    style={{ height: Math.round(h.heightPx * 0.62) + "px" }}
                  />
                  <span className="text-muted-foreground text-2xs">{h.label}</span>
                </div>
              ))}
            </div>
          )}
        </Card>

        <Card>
          <CardTitle title={t("company.org.flow", { defaultValue: "人才流动" })} sub={t("company.org.inflowSub")} />
          <div className="grid grid-cols-2 gap-5">
            <div>
              <div className="text-muted-foreground mb-2 text-xs">{t("company.org.inflow")}</div>
              <FlowList rows={inflow} fillClass="bg-foreground" />
            </div>
            <div>
              <div className="text-muted-foreground mb-2 text-xs">{t("company.org.outflow")}</div>
              <FlowList rows={outflow} fillClass="bg-muted-foreground" />
            </div>
          </div>
        </Card>

        <Card className="col-span-full">
          <CardTitle title={t("company.org.depts")} sub={t("company.org.deptsSub")} />
          {co.depts.length === 0 && (deptGap ? <FillSlot gap={deptGap} /> : <NeedInput />)}
          <div className="flex flex-col gap-3">
            {co.depts.map((d) => (
              <div key={d.name}>
                <div className="mb-[5px] flex items-center gap-2">
                  {/* 名字单行截断(真实富化可能写长串,防中文逐字竖排);delta 仅短 token 才当徽标显示 */}
                  <span className="text-foreground min-w-0 flex-1 truncate text-xs" title={d.name}>
                    {d.name}
                  </span>
                  <span className="text-muted-foreground shrink-0 text-xs tabular-nums">{d.count}</span>
                  {d.delta && d.delta.length <= 6 ? (
                    <span className={cn("shrink-0 rounded-full px-[7px] py-px text-xs font-medium", d.deltaClass)}>
                      {d.delta}
                    </span>
                  ) : null}
                </div>
                <TrackBar pct={d.pct} />
              </div>
            ))}
          </div>
        </Card>
      </div>
    </>
  );
}

function FlowList({ rows, fillClass }: { rows: { name: string; value: string; pct: number }[]; fillClass: string }) {
  if (rows.length === 0) return <NeedInput />;
  return (
    <div className="flex flex-col gap-2.5">
      {rows.map((f) => (
        <div key={f.name} className="flex items-center gap-2.5">
          <span className="text-foreground w-30 shrink-0 truncate text-xs">{f.name}</span>
          <span className="bg-muted h-1.5 flex-1 overflow-hidden rounded-full">
            <span className={cn("block h-full rounded-full", fillClass)} style={{ width: f.pct + "%" }} />
          </span>
          <span className="text-muted-foreground w-10 text-right text-xs">{f.value}</span>
        </div>
      ))}
    </div>
  );
}

/** 招聘与薪酬 —— `companyId`(仅真实后端公司)在时切空态用可操作的 FillSlot 取代 NeedInput。 */
export function HiringTab({
  co,
  companyId,
  provenance,
}: {
  co: CompanyVM;
  companyId?: string;
  provenance?: DossierSectionProvenance;
}) {
  const { t } = useTranslation("workbench");
  const status = co.sectionStatus?.hiring;
  // 薪酬无公开源 → 情报官读在招职位派生(fillableBy: ai-draft)+ 人工;节奏/停留 careers 站可抓 → 仅 AI 补齐。
  const gapFor = (field: string, shape: CompanyGap["shape"], fillableBy: FillAgent[]): CompanyGap | null =>
    companyId ? { companyId, section: "hiring", field, shape, status, fillableBy } : null;
  const salaryGap = gapFor("salaryBands", "money-bands", ["ai-draft", "manual"]);
  const rhythmGap = gapFor("hiringRhythm", "money-bands", ["careers-ai"]);
  const agingGap = gapFor("roleAging", "money-bands", ["careers-ai"]);
  return (
    <>
      <SectionState status={status} provenance={provenance} />
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Card className="col-span-full p-5">
          <div className="mb-4.5 flex items-baseline gap-3">
            <span className="text-sm font-semibold">{t("company.hiring.rhythm")}</span>
            <span className="text-muted-foreground text-xs">{t("company.hiring.rhythmSub")}</span>
          </div>
          {co.rhythm.length === 0 ? (
            rhythmGap ? (
              <FillSlot gap={rhythmGap} />
            ) : (
              <NeedInput />
            )
          ) : (
            <div className="flex h-35 items-end gap-3.5">
              {co.rhythm.map((r) => (
                <div key={r.label} className="flex h-full flex-1 flex-col items-center justify-end gap-2">
                  <span className="text-muted-foreground text-xs tabular-nums">{r.value}</span>
                  <span
                    className={cn("block w-full rounded-[4px]", r.isLast ? "bg-foreground" : "bg-muted-foreground/40")}
                    style={{ height: r.heightPx + "px" }}
                  />
                  <span className="text-muted-foreground text-xs">{r.label}</span>
                </div>
              ))}
            </div>
          )}
        </Card>

        <Card>
          <CardTitle title={t("company.hiring.aging")} sub={t("company.hiring.agingSub")} />
          {co.aging.length === 0 && (agingGap ? <FillSlot gap={agingGap} /> : <NeedInput />)}
          <div className="flex flex-col gap-3">
            {co.aging.map((a) => (
              <div key={a.title}>
                <div className="mb-[5px] flex items-center gap-2">
                  <span className="text-foreground flex-1 truncate text-xs">{a.title}</span>
                  <span className="text-muted-foreground text-xs">{a.days}</span>
                  <span className={cn("text-2xs rounded-full px-2 py-0.5 font-medium", a.statusClass)}>{a.status}</span>
                </div>
                {!a.unknownDays && <TrackBar pct={a.pct} fillClass={a.fillClass} />}
              </div>
            ))}
          </div>
        </Card>

        <Card>
          <CardTitle title={t("company.hiring.salary")} sub={t("company.hiring.salarySub")} />
          {co.salary.length === 0 && (salaryGap ? <FillSlot gap={salaryGap} /> : <NeedInput />)}
          <div className="flex flex-col gap-3.5">
            {co.salary.map((s) => (
              <div key={s.level}>
                <div className="mb-1.5 flex items-center gap-2">
                  <span className="text-foreground flex-1 text-xs">{s.level}</span>
                  <span className="text-muted-foreground text-xs">{s.theirs}</span>
                  <span className={cn("text-xs font-medium", s.gapClass)}>{s.gap}</span>
                </div>
                <span className="bg-muted mb-[3px] block h-1.5 overflow-hidden rounded-full">
                  <span className="bg-foreground block h-full rounded-full" style={{ width: s.theirsPct + "%" }} />
                </span>
                <span className="bg-muted block h-1.5 overflow-hidden rounded-full">
                  <span
                    className="bg-muted-foreground/40 block h-full rounded-full"
                    style={{ width: s.marketPct + "%" }}
                  />
                </span>
                <div className="text-muted-foreground text-2xs mt-1">{s.market}</div>
              </div>
            ))}
          </div>
        </Card>
      </div>
    </>
  );
}

/** 风险与口碑 */
export function RiskTab({
  co,
  companyId,
  provenance,
}: {
  co: CompanyVM;
  companyId?: string;
  provenance?: DossierSectionProvenance;
}) {
  const status = co.sectionStatus?.reputation;
  // 风险史 / 口碑均无公开来源 → 仅人工补齐(风险=逐行表单,口碑=对象表单)。
  const riskGap: CompanyGap | null = companyId
    ? { companyId, section: "reputation", field: "risks", shape: "risk-list", status, fillableBy: ["manual"] }
    : null;
  const reviewsGap: CompanyGap | null = companyId
    ? { companyId, section: "reputation", field: "reviews", shape: "reviews-object", status, fillableBy: ["manual"] }
    : null;
  const { t } = useTranslation("workbench");
  return (
    <>
      <SectionState status={status} provenance={provenance} />
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Card>
          <CardTitle title={t("company.risk.title")} sub={t("company.risk.sub")} />
          <div className="flex flex-col gap-3">
            {co.risks.map((r) => (
              <div key={r.type + r.date} className="border-muted rounded-md border px-3.5 py-3">
                <div className="mb-1.5 flex items-center gap-2">
                  <span className="text-muted-foreground bg-muted rounded-full px-2 py-0.5 text-xs">{r.type}</span>
                  <span className="text-muted-foreground text-xs">{r.date}</span>
                  <div className="flex-1" />
                  <span className={r.levelClass}>{r.level}</span>
                </div>
                <div className="text-foreground text-sm leading-relaxed text-pretty">{r.text}</div>
              </div>
            ))}
            {co.noRisk &&
              (riskGap ? (
                <FillSlot gap={riskGap} label={t("company.risk.empty")} />
              ) : (
                <div className="text-muted-foreground py-5 text-center text-sm">{t("company.risk.empty")}</div>
              ))}
          </div>
        </Card>

        <Card>
          <CardTitle title={t("company.reviews.title")} sub={t("company.reviews.sub")} />
          {co.reviewScore === TBD ? (
            reviewsGap ? (
              <FillSlot gap={reviewsGap} />
            ) : (
              <NeedInput />
            )
          ) : (
            <>
              <div className="mb-4.5 flex items-baseline gap-2.5">
                <span className="text-3xl font-semibold tracking-tight">{co.reviewScore}</span>
                <span className="text-muted-foreground text-xs">{co.reviewTrend}</span>
              </div>
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <div className="text-muted-foreground mb-2 text-xs">{t("company.reviews.pos")}</div>
                  <div className="flex flex-wrap gap-1.5">
                    {co.reviewPos.map((w) => (
                      <span key={w} className="text-success bg-success/10 rounded-full px-2 py-0.5 text-xs">
                        {w}
                      </span>
                    ))}
                  </div>
                </div>
                <div>
                  <div className="text-muted-foreground mb-2 text-xs">{t("company.reviews.neg")}</div>
                  <div className="flex flex-wrap gap-1.5">
                    {co.reviewNeg.map((w) => (
                      <span key={w} className="text-warning bg-warning/10 rounded-full px-2 py-0.5 text-xs">
                        {w}
                      </span>
                    ))}
                    {co.noNeg && <span className="text-muted-foreground text-xs">{t("company.reviews.noSample")}</span>}
                  </div>
                </div>
              </div>
            </>
          )}
        </Card>

        {/* 同行在服务 —— 按稿归位到「风险口碑」:打单前先知道谁在抢(竞争维度)。 */}
        <Card className="col-span-full">
          <CardTitle title={t("company.hiring.vendors")} sub={t("company.hiring.vendorsSub")} />
          {co.vendors.length === 0 && <NeedInput />}
          <div className="flex flex-col gap-2.5">
            {co.vendors.map((v) => (
              <div key={v.name} className="flex items-center gap-2.5">
                <span className={v.vendorClass}>{v.name}</span>
                <span className="text-muted-foreground flex-1 text-xs">{v.status}</span>
              </div>
            ))}
          </div>
        </Card>

        <HistoryCard co={co} className="col-span-full" />
      </div>
    </>
  );
}

/** 企业关系 —— 自上而下的集团结构图 + 数据口径归属，仅集团型企业（有母/子公司）出现 */
type RelNode = { id?: string; name: string; initial: string; scope: string | null; status?: string; current?: boolean };

export function RelationsTab({ co }: { co: CompanyVM }) {
  const { t } = useTranslation("workbench");
  const { navigate } = useRouter();
  const r = co.relations;

  // 当前节点 + 兄弟主体同处一层（都挂在母公司下）
  const peers: RelNode[] = [{ ...r.self, current: true }, ...r.siblings];

  const NodeCard = ({ n }: { n: RelNode }) => {
    const inner = (
      <>
        <span
          className={cn(
            "flex h-9 w-9 shrink-0 items-center justify-center rounded-[9px] text-sm font-semibold",
            n.current ? "bg-foreground text-background" : "bg-muted text-foreground",
          )}
        >
          {n.initial}
        </span>
        <div className="min-w-0 flex-1 text-left">
          <div className="text-foreground mb-0.5 flex items-center gap-1.5">
            <span className="truncate text-sm font-medium">{n.name}</span>
            {n.current && (
              <span className="text-muted-foreground bg-muted text-2xs shrink-0 rounded-full px-[6px] py-px">
                {t("company.relations.current")}
              </span>
            )}
          </div>
          <div className="flex min-w-0 items-center gap-1.5">
            {n.scope && (
              <span className="text-primary border-primary/30 bg-primary/5 text-2xs shrink-0 rounded-full border px-[6px] py-px whitespace-nowrap">
                {t("company.scopeTag", { scope: n.scope })}
              </span>
            )}
            {!n.current && n.status && <span className="text-muted-foreground text-2xs truncate">{n.status}</span>}
          </div>
        </div>
      </>
    );
    const base = "flex w-64 max-w-full items-center gap-2.5 rounded-xl border px-3 py-2.5 transition";
    return n.id && !n.current ? (
      <button
        type="button"
        onClick={() => navigate(`/workbench/companies/${n.id}`)}
        className={cn(
          base,
          "border-border bg-card hover:border-primary/40 cursor-pointer shadow-sm transition-colors hover:shadow-md",
        )}
      >
        {inner}
      </button>
    ) : (
      <div
        className={cn(
          base,
          n.current ? "border-foreground/25 bg-muted/40 ring-foreground/10 ring-1" : "border-border bg-card",
        )}
      >
        {inner}
      </div>
    );
  };

  // 一层节点：单个直连，多个走「横向母线 + 各自竖直落线」
  const Tier = ({ nodes }: { nodes: RelNode[] }) =>
    nodes.length === 1 ? (
      <NodeCard n={nodes[0]} />
    ) : (
      <div className="flex flex-col items-center">
        <span className="bg-border h-px" style={{ width: `${(nodes.length - 1) * 17.5}rem` }} />
        <div className="flex items-start gap-6">
          {nodes.map((n) => (
            <div key={n.id ?? n.name} className="flex flex-col items-center">
              <span className="bg-border h-4 w-px" />
              <NodeCard n={n} />
            </div>
          ))}
        </div>
      </div>
    );

  const spine = <span className="bg-border h-6 w-px" />;

  return (
    <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-[1.5fr_1fr]">
      <Card className="overflow-x-auto p-6">
        <CardTitle title={t("company.relations.structure")} sub={t("company.relations.structureSub")} />
        <div className="flex min-w-max flex-col items-center pt-1 pb-1">
          {r.parent && (
            <>
              <NodeCard
                n={{
                  id: r.parent.id,
                  name: r.parent.name,
                  initial: r.parent.name.slice(0, 1),
                  scope: "集团",
                  status: r.parent.meta,
                }}
              />
              {spine}
            </>
          )}
          <Tier nodes={peers} />
          {r.children.length > 0 && (
            <>
              {spine}
              <Tier nodes={r.children} />
            </>
          )}
        </div>
      </Card>

      <Card>
        <CardTitle title={t("company.relations.scopeMap")} sub={t("company.relations.scopeMapSub")} />
        <div className="flex flex-col gap-3.5">
          <div>
            <span className="text-primary border-primary/30 bg-primary/5 text-2xs rounded-full border px-[7px] py-px">
              {t("company.relations.groupScope")}
            </span>
            <div className="text-muted-foreground mt-1.5 text-xs leading-relaxed">
              {t("company.relations.scopeGroupItems")}
            </div>
          </div>
          <div>
            <span className="text-primary border-primary/30 bg-primary/5 text-2xs rounded-full border px-[7px] py-px">
              {t("company.relations.entityScope")}
            </span>
            <div className="text-muted-foreground mt-1.5 text-xs leading-relaxed">
              {t("company.relations.scopeEntityItems")}
            </div>
          </div>
        </div>
      </Card>
    </div>
  );
}

/**
 * 简历反推 —— 把人才库里在该企业任职过的候选人经历汇成企业内部情报。
 * 没有相关简历时保持设计稿的空态。
 */
export function InsiderTab({ coId, coName }: { coId: string; coName: string }) {
  const { t } = useTranslation("workbench");
  const { navigate } = useRouter();
  const ins = insiderFor(coId);

  if (!ins) {
    return (
      <div className="flex w-full flex-col items-center px-6 pt-14 pb-10 text-center">
        <span className="bg-muted text-muted-foreground/70 mb-4 flex h-12 w-12 items-center justify-center rounded-full">
          <FileSearch className="h-5.5 w-5.5" />
        </span>
        <div className="text-foreground mb-1.5 text-base font-semibold">{t("company.insider.emptyHeadline")}</div>
        <div className="text-muted-foreground mb-5 max-w-sm text-sm text-pretty">
          {t("company.insider.emptyGap", { name: coName })}
        </div>
        <button
          type="button"
          onClick={() => navigate("/workbench/talents")}
          className="bg-foreground text-background h-9 cursor-pointer rounded-md border-none px-4 text-sm font-medium"
        >
          {t("company.insider.emptyCtaTalents")}
        </button>
      </div>
    );
  }

  return (
    <>
      <Card className="mb-4 flex flex-wrap items-center gap-3.5 px-5 py-4.5">
        <span className="text-primary text-xs font-semibold">{t("company.insider.label")}</span>
        <span className="text-foreground text-sm">
          {t("company.insider.samples", { count: ins.samples, level: ins.confidence })}
        </span>
        <div className="flex-1" />
        <span className="text-muted-foreground text-xs">{t("company.insider.source")}</span>
        {ins.contributors.map((c) => (
          <button
            key={c.id + c.period}
            type="button"
            onClick={() => navigate(`/workbench/talents/${c.id}`)}
            className="text-foreground bg-background border-border cursor-pointer rounded-full border px-2.5 py-[3px] text-xs"
          >
            {c.name} · {c.period}
          </button>
        ))}
      </Card>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Card>
          <CardTitle title={t("company.insider.org")} sub={t("company.insider.orgSub")} />
          <div className="flex flex-col gap-3">
            {ins.org.map((o, i) => (
              <div key={o.role + i} className="border-muted rounded-md border px-3.5 py-3">
                <div className="mb-1.5 flex items-center gap-2">
                  <span className="text-muted-foreground bg-muted rounded-full px-2 py-0.5 text-xs">
                    {o.dept || "—"}
                  </span>
                  <span className="text-sm font-medium">{o.role}</span>
                </div>
                <div className="text-muted-foreground text-xs leading-relaxed">
                  {t("company.insider.reportsTo", { report: o.report || "—", team: o.team || "—" })}
                </div>
              </div>
            ))}
          </div>
        </Card>

        <Card>
          <CardTitle title={t("company.insider.comp")} sub={t("company.insider.compSub")} />
          <div className="flex flex-col gap-2.5">
            {ins.comp.map((c, i) => (
              <div key={c.role + i} className="border-muted flex items-center gap-2.5 border-b pb-2.5">
                <div className="min-w-0 flex-1">
                  <div className="text-sm font-medium">{c.role}</div>
                  <div className="text-muted-foreground text-xs">{c.period}</div>
                </div>
                <span className="text-sm font-semibold">{c.comp || "—"}</span>
              </div>
            ))}
          </div>
        </Card>

        <Card>
          <CardTitle title={t("company.insider.interview")} sub={t("company.insider.interviewSub")} />
          <div className="flex flex-col gap-3">
            {ins.interviews.map((i) => (
              <div key={i.who}>
                <div className="mb-1.5 flex items-center gap-2.5">
                  <span className="text-sm font-semibold">{i.rounds}</span>
                  <span className="text-primary bg-primary/10 rounded-full px-2 py-0.5 text-xs">{i.days}</span>
                  <div className="flex-1" />
                  <span className="text-muted-foreground text-xs">{t("company.insider.from", { who: i.who })}</span>
                </div>
                <div className="text-muted-foreground text-xs leading-relaxed text-pretty">{i.note}</div>
              </div>
            ))}
            {ins.interviews.length === 0 && (
              <div className="text-muted-foreground text-xs">{t("company.insider.noInterview")}</div>
            )}
          </div>
        </Card>

        <Card>
          <CardTitle title={t("company.insider.leave")} sub={t("company.insider.leaveSub")} />
          <div className="flex flex-col gap-3">
            {ins.leaves.map((l) => (
              <div key={l.who} className="flex items-start gap-2.5">
                <span className="text-muted-foreground w-13 shrink-0 pt-0.5 text-xs">{l.who}</span>
                <span className="text-foreground flex-1 text-xs leading-relaxed text-pretty">{l.reason || "—"}</span>
              </div>
            ))}
          </div>
        </Card>

        <Card>
          <CardTitle title={t("company.insider.stack")} />
          <div className="flex flex-wrap gap-1.5">
            {ins.stack.map((s) => (
              <span
                key={s}
                className="text-foreground border-border bg-background rounded-full border px-2.5 py-[3px] text-xs"
              >
                {s}
              </span>
            ))}
          </div>
        </Card>

        <Card>
          <CardTitle title={t("company.insider.projects")} />
          <div className="flex flex-col gap-2">
            {ins.projects.map((p) => (
              <div key={p} className="text-foreground text-xs leading-relaxed text-pretty">
                {p}
              </div>
            ))}
          </div>
        </Card>
      </div>
    </>
  );
}
