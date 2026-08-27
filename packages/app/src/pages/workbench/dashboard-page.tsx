import { useTranslation } from "react-i18next";

import { cn } from "@/lib/utils";
import { ScrollArea } from "@/components/ui/scroll-area";

import { WorkbenchOverlays } from "./components/overlays";
import { WorkbenchHeader } from "./components/workbench-header";
import { WorkbenchToast } from "./components/workbench-toast";
import {
  AGING,
  ASSIGN,
  CALIB_ROWS,
  DASH,
  DASH_SECTIONS,
  DELIVER_FUNNEL,
  DELIVER_WIDTHS,
  FUNC_PASS,
  INDUSTRY_BARS,
  INSIDER_IMPACT,
  LEADERBOARD,
  MY_CONVERT,
  MY_FOCUS,
  SIG_VALUE,
  SPEED_ROWS,
  TABLE_HEAD,
  TREND_VALUES,
  TREND_WEEKS,
} from "./dashboard-data";
import type { RoleKey, SigKey } from "./data";
import { useWorkbenchUIStore } from "./store/workbench-store";
import { SIG_SOLID } from "./styles";

const ROLE_TABS: RoleKey[] = ["exec", "lead", "bd", "deliver"];
const SIG_GRID = "1.4fr 1fr 1fr 1fr 1.2fr 1.6fr";
// SIG_VALUE 行序对应的信号 key —— 用于给"信号类型的实际价值"表挂上与雷达一致的信号色点。
const SIG_VALUE_KEYS: SigKey[] = ["fin", "exec", "hire", "biz", "bid", "brand", "risk"];
// 漏斗自上而下逐级变浅，末端 primary 收口。
const FUNNEL_TONE = ["bg-foreground", "bg-foreground/75", "bg-foreground/50", "bg-foreground/30", "bg-primary"];

function segClass(active: boolean): string {
  return cn(
    "h-6.5 cursor-pointer rounded-md border-none px-3 text-xs font-medium",
    active ? "bg-card text-foreground shadow-sm" : "bg-transparent text-muted-foreground",
  );
}

/** 工作台 · 数据大盘 —— 设计稿 isDash 分支，模块按角色显隐 */
export function DashboardPage() {
  const { t } = useTranslation("workbench");
  const role = useWorkbenchUIStore((s) => s.role);
  const setRole = useWorkbenchUIStore((s) => s.setRole);
  const d = DASH[role];
  const show = (key: keyof typeof DASH_SECTIONS) => DASH_SECTIONS[key].includes(role);

  const trendMax = Math.max(...TREND_VALUES);
  const industryMax = Math.max(...INDUSTRY_BARS.map((b) => b[1]));

  return (
    <div className="bg-background relative flex min-w-0 flex-1 flex-col">
      <WorkbenchHeader crumbs={[{ label: t("nav.dash") }]} />

      <ScrollArea className="h-full w-full">
        <div className="px-7 pt-6 pb-18">
          <div className="mb-4.5 flex items-end gap-3">
            <div className="flex-1">
              <div className="mb-1.5 flex items-center gap-2.5">
                <h1 className="text-2xl font-semibold tracking-tight">{d.title}</h1>
                <span className="text-primary bg-primary/10 rounded-full px-2.5 py-[3px] text-xs">{d.badge}</span>
              </div>
              <div className="text-muted-foreground text-sm">{d.sub}</div>
            </div>
            <div className="flex items-center gap-2.5">
              <span className="text-muted-foreground text-xs">{t("dash.perspective")}</span>
              <div className="bg-muted flex gap-0.5 rounded-md p-[3px]">
                {ROLE_TABS.map((k) => (
                  <button key={k} type="button" onClick={() => setRole(k)} className={segClass(role === k)}>
                    {t(`dash.role.${k}`)}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Hero + 三个 KPI */}
          <div className="mb-5.5 grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-[1.35fr_1fr_1fr_1fr]">
            <div className="flex flex-col rounded-[12px] bg-zinc-950 px-6 py-5.5">
              <div className="mb-2.5 text-xs text-zinc-400">{d.hero[0]}</div>
              <div className="mb-2.5 flex items-baseline gap-2.5">
                <span className="text-4xl leading-none font-semibold tracking-tight text-white">{d.hero[1]}</span>
                <span className="text-sm font-medium text-green-400">
                  {d.hero[2].startsWith("+") ? "↑ " + d.hero[2].slice(1) : d.hero[2]}
                </span>
              </div>
              <div className="mb-4 text-xs leading-relaxed text-pretty text-zinc-400">{d.hero[3]}</div>
              <div className="flex-1" />
              <div className="flex h-11 items-end gap-[5px]">
                {TREND_VALUES.map((v, i) => (
                  <div key={i} className="flex h-full flex-1 items-end">
                    <span
                      className={cn("block w-full rounded-[3px]", i === 7 ? "bg-white" : "bg-white/28")}
                      style={{ height: Math.round((v / trendMax) * 42) + "px" }}
                    />
                  </div>
                ))}
              </div>
            </div>

            {d.kpis.map(([label, value, delta, note]) => (
              <div key={label} className="bg-card border-border flex flex-col rounded-[12px] border px-5 py-5.5">
                <div className="text-muted-foreground mb-3 text-xs">{label}</div>
                <div className="mb-2 flex items-baseline gap-2">
                  <span className="text-3xl leading-none font-semibold tracking-tight">{value}</span>
                  <DeltaBadge delta={delta} />
                </div>
                <div className="flex-1" />
                <div className="text-muted-foreground text-xs">{note}</div>
              </div>
            ))}
          </div>

          {/* 主流看板的卡片网格：小卡随屏加列（1→2→3），宽卡/表 span 占整行。
              不加 items-start —— 让同一行卡片按最高者拉伸等高，行内不再高低不齐。 */}
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2 2xl:grid-cols-3">
            {show("trend") && (
              <Card span="full">
                <Title t={t("dash.trend.title")} s={t("dash.trend.sub")} bottom="mb-4.5" />
                <div className="flex h-45 items-end gap-3.5">
                  {TREND_WEEKS.map((label, i) => (
                    <div key={label} className="flex h-full flex-1 flex-col items-center justify-end gap-2">
                      <span className="text-muted-foreground text-xs tabular-nums">{TREND_VALUES[i]}</span>
                      <span
                        className={cn(
                          "block w-full rounded-[4px]",
                          i === 7 ? "bg-foreground" : "bg-muted-foreground/40",
                        )}
                        style={{ height: Math.round((TREND_VALUES[i] / trendMax) * 130) + "px" }}
                      />
                      <span className="text-muted-foreground text-xs">{label}</span>
                    </div>
                  ))}
                </div>
              </Card>
            )}

            {show("industry") && (
              <Card>
                <div className="mb-4 text-sm font-semibold">{t("dash.industry")}</div>
                <div className="flex flex-col gap-3">
                  {INDUSTRY_BARS.map(([label, n, pct]) => (
                    <div key={label}>
                      <div className="mb-[5px] flex items-center gap-2">
                        <span className="text-foreground flex-1 text-xs">{label}</span>
                        <span className="text-muted-foreground text-xs">{pct}</span>
                      </div>
                      <Track pct={(n / industryMax) * 100} />
                    </div>
                  ))}
                </div>
              </Card>
            )}

            {show("sigValue") && (
              <Card span="full">
                <Title t={t("dash.sigValue.title")} s={t("dash.sigValue.sub")} />
                <div className="overflow-x-auto">
                  <div className="min-w-[560px]">
                    <div className="border-muted grid gap-3 border-b pb-2.5" style={{ gridTemplateColumns: SIG_GRID }}>
                      {(["type", "count", "claim", "win", "fee", "rel"] as const).map((h) => (
                        <div key={h} className="text-muted-foreground text-xs">
                          {t(`dash.sigCols.${h}`)}
                        </div>
                      ))}
                    </div>
                    {SIG_VALUE.map(([type, count, claim, win, fee, rel], i) => (
                      <div
                        key={type}
                        className="border-muted grid items-center gap-3 border-b py-3"
                        style={{ gridTemplateColumns: SIG_GRID }}
                      >
                        <div className="flex items-center gap-2 text-sm font-medium">
                          <span className={cn("size-1.5 shrink-0 rounded-full", SIG_SOLID[SIG_VALUE_KEYS[i]])} />
                          {type}
                        </div>
                        <div className="text-muted-foreground text-sm">{count}</div>
                        <div className="text-muted-foreground text-sm">{claim}</div>
                        <div
                          className={cn(
                            "text-sm font-semibold",
                            rel >= 80 ? "text-foreground" : "text-muted-foreground",
                          )}
                        >
                          {win}
                        </div>
                        <div className="text-muted-foreground text-sm">{fee}</div>
                        <Track
                          pct={rel}
                          fillClass={
                            rel >= 80 ? "bg-foreground" : rel >= 50 ? "bg-muted-foreground" : "bg-muted-foreground/40"
                          }
                        />
                      </div>
                    ))}
                  </div>
                </div>
              </Card>
            )}

            {show("speed") && (
              <Card>
                <Title t={t("dash.speed.title")} s={t("dash.speed.sub")} />
                <RateRows
                  rows={SPEED_ROWS.map(([label, count, rate]) => ({
                    label,
                    note: t("dash.rows", { count }),
                    value: rate,
                    pct: (parseInt(rate, 10) / 41) * 100,
                    fillClass: parseInt(rate, 10) >= 29 ? "bg-foreground" : "bg-muted-foreground/40",
                  }))}
                />
              </Card>
            )}

            {show("calib") && (
              <Card>
                <Title t={t("dash.calib.title")} s={t("dash.calib.sub")} />
                <RateRows
                  rows={CALIB_ROWS.map(([label, count, rate]) => ({
                    label,
                    note: t("dash.rows", { count }),
                    value: rate,
                    pct: (parseInt(rate, 10) / 45) * 100,
                    fillClass: "bg-foreground",
                  }))}
                />
              </Card>
            )}

            {show("insiderImpact") && (
              <Card>
                <Title t={t("dash.insider.title")} s={t("dash.insider.sub")} />
                <div className="flex flex-col gap-4">
                  {INSIDER_IMPACT.map(([label, win, cycle, rel]) => (
                    <div key={label}>
                      <div className="mb-[5px] flex items-baseline gap-2">
                        <span className="text-foreground flex-1 text-xs">{label}</span>
                        <span className="text-muted-foreground text-xs">{cycle}</span>
                        <span className="text-base font-semibold">{win}</span>
                      </div>
                      <Track pct={rel} fillClass={rel === 100 ? "bg-foreground" : "bg-muted-foreground/40"} />
                    </div>
                  ))}
                </div>
              </Card>
            )}

            {show("deliverFunnel") && (
              <Card span="full">
                <Title t={t("dash.funnel.title")} s={t("dash.funnel.sub")} bottom="mb-4.5" />
                <div className="flex items-end gap-2">
                  {DELIVER_FUNNEL.map(([label, value, rate], i) => (
                    <div key={label} className="flex-1">
                      <div className="mb-2 flex items-baseline gap-[5px]">
                        <span className="text-lg font-semibold tracking-tight">{value}</span>
                        <span className="text-muted-foreground text-xs">{rate}</span>
                      </div>
                      <div
                        className={cn("h-1.5 rounded-full", FUNNEL_TONE[i])}
                        style={{ width: DELIVER_WIDTHS[i] + "%" }}
                      />
                      <div className="text-muted-foreground mt-2 text-xs">{label}</div>
                    </div>
                  ))}
                </div>
              </Card>
            )}

            {show("funcPass") && (
              <Card>
                <Title t={t("dash.funcPass.title")} s={t("dash.funcPass.sub")} />
                <RateRows
                  rows={FUNC_PASS.map(([func, submit, interview, hire, cycle, rel]) => ({
                    label: func,
                    note: t("dash.funcPassNote", { submit, interview, cycle }),
                    value: hire,
                    pct: rel,
                    fillClass: "bg-foreground",
                  }))}
                />
              </Card>
            )}

            {show("assign") && (
              <Card span="full">
                <Title t={t("dash.assign.title")} s={t("dash.assign.sub")} />
                <div className="flex flex-col gap-3">
                  {ASSIGN.map(([company, job, score, reason, action]) => (
                    <div key={company} className="border-muted flex items-start gap-3.5 border-b pb-3">
                      <span className="w-8 shrink-0 text-base font-semibold">{score}</span>
                      <div className="w-42 shrink-0">
                        <div className="text-sm font-medium">{company}</div>
                        <div className="text-muted-foreground text-xs">{job}</div>
                      </div>
                      <div className="text-muted-foreground flex-1 text-xs leading-relaxed text-pretty">{reason}</div>
                      <span className="text-primary bg-primary/10 shrink-0 rounded-full px-3 py-1 text-xs font-medium">
                        {action}
                      </span>
                    </div>
                  ))}
                </div>
              </Card>
            )}

            {show("myFocus") && (
              <>
                <Card>
                  <Title t={t("dash.convert.title")} s={t("dash.convert.sub")} bottom="mb-4.5" />
                  <div className="flex flex-col gap-3.5">
                    {MY_CONVERT.map(([label, value, rate], i) => (
                      <div key={label}>
                        <div className="mb-[5px] flex items-baseline gap-2">
                          <span className="text-foreground flex-1 text-xs">{label}</span>
                          <span className="text-muted-foreground text-xs">{rate}%</span>
                          <span className="text-base font-semibold">{value}</span>
                        </div>
                        <div
                          className={cn(
                            "h-1.5 rounded-full",
                            ["bg-foreground", "bg-foreground/75", "bg-foreground/50", "bg-primary"][i],
                          )}
                          style={{ width: rate + "%" }}
                        />
                      </div>
                    ))}
                  </div>
                </Card>
                <Card>
                  <Title t={t("dash.focus.title")} s={t("dash.focus.sub")} />
                  <div className="flex flex-col gap-3">
                    {MY_FOCUS.map(([who, what, due]) => (
                      <div key={who} className="border-muted flex items-start gap-2.5 border-b pb-3">
                        <div className="min-w-0 flex-1">
                          <div className="mb-0.5 text-sm font-medium">{who}</div>
                          <div className="text-muted-foreground text-xs leading-snug text-pretty">{what}</div>
                        </div>
                        <span
                          className={cn(
                            "rounded-full px-[9px] py-0.5 text-xs font-medium",
                            due === "今天"
                              ? "text-destructive bg-destructive/10"
                              : due === "明天"
                                ? "text-warning bg-warning/10"
                                : "text-muted-foreground bg-muted",
                          )}
                        >
                          {due}
                        </span>
                      </div>
                    ))}
                  </div>
                </Card>
              </>
            )}

            {show("aging") && (
              <Card span="full">
                <Title t={t("dash.aging.title")} s={t("dash.aging.sub")} />
                <div className="flex flex-col gap-2.5">
                  {AGING.map(([company, job, score, age, owner]) => (
                    <div key={company + job} className="border-muted flex items-center gap-3.5 border-b pb-2.5">
                      <span className="w-8 shrink-0 text-base font-semibold">{score}</span>
                      <span className="w-27.5 shrink-0 text-sm font-medium">{company}</span>
                      <span className="text-muted-foreground flex-1 text-sm">{job}</span>
                      <span className="text-muted-foreground w-20 text-xs">{owner}</span>
                      <span
                        className={cn(
                          "rounded-full px-2 py-0.5 text-xs font-medium",
                          parseInt(age, 10) >= 12 ? "text-destructive bg-destructive/10" : "text-warning bg-warning/10",
                        )}
                      >
                        {age}
                      </span>
                    </div>
                  ))}
                </div>
              </Card>
            )}

            {show("board") && (
              <Card span="full">
                <div className="mb-3.5 text-sm font-semibold">{t("dash.leaderboard")}</div>
                <div className="overflow-x-auto">
                  <div className="min-w-[640px]">
                    <div className="border-muted grid grid-cols-6 gap-2 border-b pb-2.5">
                      {TABLE_HEAD.map((h) => (
                        <div key={h} className="text-muted-foreground text-xs">
                          {h}
                        </div>
                      ))}
                    </div>
                    {LEADERBOARD.map(([initial, name, claimed, contacted, orders, rate, amount]) => (
                      <div key={name} className="border-muted grid grid-cols-6 items-center gap-2 border-b py-3">
                        <div className="flex items-center gap-2">
                          <span className="bg-muted text-muted-foreground text-2xs flex h-6 w-6 items-center justify-center rounded-full font-semibold">
                            {initial}
                          </span>
                          <span className="text-sm font-medium">{name}</span>
                        </div>
                        <div className="text-muted-foreground text-sm">{claimed}</div>
                        <div className="text-muted-foreground text-sm">{contacted}</div>
                        <div className="text-muted-foreground text-sm">{orders}</div>
                        <div className="text-muted-foreground text-sm">{rate}</div>
                        <div className="text-sm font-semibold">{amount}</div>
                      </div>
                    ))}
                  </div>
                </div>
              </Card>
            )}
          </div>
        </div>
      </ScrollArea>

      <WorkbenchToast />
      <WorkbenchOverlays />
    </div>
  );
}

/**
 * KPI 变化量徽章 —— 主流看板惯例：数值型带方向箭头(↑/↓)+ 极性色；定性文案(逾期/待/需)按状态着色、不带箭头。
 * 箭头替代正负号(↑ 22% 而非 ↑ +22%)。
 */
function DeltaBadge({ delta }: { delta: string }) {
  const up = delta.startsWith("+");
  const down = delta.startsWith("-");
  const tone =
    delta === "—"
      ? "text-muted-foreground/60"
      : down || delta.startsWith("逾期")
        ? "text-destructive"
        : delta.startsWith("待") || delta.startsWith("需")
          ? "text-warning"
          : "text-success";
  const text = up || down ? delta.slice(1) : delta;
  return (
    <span className={cn("text-xs font-medium", tone)}>
      {up ? "↑ " : down ? "↓ " : ""}
      {text}
    </span>
  );
}

/** span: "wide" = 占 2/3(大屏)/整行(中屏)；"full" = 始终整行(表格/宽图)；缺省 = 单格。 */
function Card({ children, span }: { children: React.ReactNode; span?: "wide" | "full" }) {
  return (
    <div
      className={cn(
        "bg-card border-border rounded-[12px] border p-[22px]",
        span === "full" && "col-span-full",
        span === "wide" && "lg:col-span-2",
      )}
    >
      {children}
    </div>
  );
}

function Title({ t, s, bottom = "mb-4" }: { t: string; s?: string; bottom?: string }) {
  return (
    <>
      <div className={cn("text-sm font-semibold", s ? "mb-1" : bottom)}>{t}</div>
      {s && <div className={cn("text-muted-foreground text-xs", bottom)}>{s}</div>}
    </>
  );
}

function Track({ pct, fillClass = "bg-foreground" }: { pct: number; fillClass?: string }) {
  return (
    <span className="bg-muted block h-1.5 overflow-hidden rounded-full">
      <span className={cn("block h-full rounded-full", fillClass)} style={{ width: pct + "%" }} />
    </span>
  );
}

function RateRows({
  rows,
}: {
  rows: { label: string; note: string; value: string; pct: number; fillClass: string }[];
}) {
  return (
    <div className="flex flex-col gap-3.5">
      {rows.map((r) => (
        <div key={r.label}>
          <div className="mb-[5px] flex items-baseline gap-2">
            <span className="text-foreground flex-1 text-xs">{r.label}</span>
            <span className="text-muted-foreground text-xs">{r.note}</span>
            <span className="text-sm font-semibold">{r.value}</span>
          </div>
          <Track pct={r.pct} fillClass={r.fillClass} />
        </div>
      ))}
    </div>
  );
}
