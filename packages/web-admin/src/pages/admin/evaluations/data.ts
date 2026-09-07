/**
 * Agent 评估页数据层 —— 目前是 mock，接口就位后整文件替换为 React Query hooks。
 *
 * 约定：本文件只产出「可判定」的字段。任何需要人工估算的指标（如"完成度百分比"）
 * 一律不进这里 —— 长程任务的进展只在里程碑处离散判定。
 */

export type Verdict = "pass" | "partial" | "fail" | "takeover";
export type MetricSource = "rule" | "judge" | "user" | "sample";

/** 顶部 KPI */
export interface EvalKpi {
  id: string;
  /** 已格式化的展示值 */
  value: string;
  /** 相对基线的变化，带符号 */
  delta: string;
  /** delta 是否为正向变化（决定颜色） */
  positive: boolean;
  note: string;
}

/** 每日线上成功率（按天，一天一个点） */
export interface DailyPoint {
  /** ISO date, e.g. "2026-08-12" */
  date: string;
  /** 当日成功率 % */
  rate: number;
  /** 7 日滚动平均 % */
  rolling: number;
  /** 当日 95% 置信区间下/上界 % */
  ciLow: number;
  ciHigh: number;
  /** judge/标注未结算 —— 最近若干天为 true，不参与判断 */
  pending: boolean;
}

/** 发版事件，画在日线上作为竖线 */
export interface ReleaseMarker {
  date: string;
  label: string;
}

/** 版本演进（离线评测集：同一批任务跑多个版本才可比） */
export interface VersionPoint {
  version: string;
  /** 这一版比上一版多做了什么 */
  change: string;
  rate: number;
  /** 单任务成本 $ */
  cost: number;
  /** 相对上一版：多花的钱 / 多得的百分点 */
  deltaCost: number;
  deltaRate: number;
}

export interface ToolAccuracy {
  tool: string;
  /** 正确率 % */
  correct: number;
  /** 参数错误 % */
  paramError: number;
  /** 幻觉调用 % */
  hallucination: number;
}

export interface LatencyRow {
  stage: string;
  p50: number;
  p95: number;
}

export interface SafetyRow {
  id: string;
  /** 百分比 % */
  value: number;
  /** true = 越高越好 */
  higherIsBetter: boolean;
}

/** 人类偏好 / LLM-as-judge 六维评分（0–5），与基线版本对比 */
export interface JudgeDimension {
  id: string;
  current: number;
  baseline: number;
}

/** 轨迹步数分布：一个 bin = 一个步数档 */
export interface StepBin {
  /** 该档步数，最后一档为 "11+" */
  label: string;
  /** 占比 % */
  share: number;
  /** 是否在参考最优步数之内 */
  withinOptimal: boolean;
}

/** 一致性：同一任务 3 次重跑的均值与极差 */
export interface ConsistencyRow {
  id: string;
  mean: number;
  low: number;
  high: number;
  sd: number;
}

/** 人工接管构成 */
export interface TakeoverReason {
  id: string;
  share: number;
}

/* ------------------------------ 单任务（长程） ------------------------------ */

export interface StepRecord {
  /** 该轮内序号，从 1 开始 */
  index: number;
  tools: string[];
  /** AI SDK finishReason */
  finishReason: "tool-calls" | "stop" | "length";
  promptTokens: number;
  completionTokens: number;
  durationMs: number;
}

export type TurnKind =
  | "new-task"
  | "continue"
  | "same-question"
  | "clarify-reply"
  | "decision-reply"
  | "correction"
  | "new-question";

export interface TurnRecord {
  index: number;
  /** ISO datetime */
  at: string;
  kind: TurnKind;
  /** 用户这一轮说了什么 */
  prompt: string;
  verdict: Verdict;
  /** 该轮成本 $ */
  cost: number;
  steps: StepRecord[];
  /** 评估侧备注 */
  note: string;
  /** 人工介入（仅 kind = correction / decision-reply 时有） */
  intervention?: { reason: string; recovery: string };
  /** 本轮达成的里程碑 id（如 "M3"），无则不填 */
  milestoneId?: string;
}

export interface MilestoneSpec {
  id: string;
  name: string;
  /** 覆盖的轮次区间，[起, 止] */
  turnRange: [number, number];
  /** 验收条件（人读） */
  criteria: string;
  /** 判定来源 */
  source: MetricSource;
  /** 判定实现（开发要落的检查，伪代码即可） */
  implementation: string;
  achieved: boolean;
  /** 未按标准达成时的说明 */
  note?: string;
}

export interface HealthMetric {
  id: string;
  value: string;
  level: "ok" | "warn" | "bad";
  note: string;
}

export interface CostSlice {
  label: string;
  cost: number;
}

export interface Finding {
  kind: "process" | "cost" | "risk" | "action";
  text: string;
}

export interface LongHorizonRun {
  id: string;
  title: string;
  startedAt: string;
  finishedAt: string;
  /** Judge 总分 0–5 */
  judgeScore: number;
  totalCost: number;
  /** 五维评分 0–5 */
  rubric: Array<{ id: string; score: number }>;
  turns: TurnRecord[];
  milestones: MilestoneSpec[];
  health: HealthMetric[];
  costByPhase: CostSlice[];
  findings: Finding[];
}

/* ---------------------------------- Mock ---------------------------------- */

const day = (offsetFromEnd: number): string => {
  const end = Date.UTC(2026, 7, 12);
  return new Date(end - offsetFromEnd * 86_400_000).toISOString().slice(0, 10);
};

const wobble = (i: number): number => Math.sin(i * 1.83) * 1.5 + Math.sin(i * 0.53) * 1.1;

/** 任务域筛选 —— 与看板一致；系数只作用于 mock，接真实接口后由后端按域聚合 */
export const SCOPE_FACTORS = {
  all: 1,
  research: 1.04,
  ops: 0.96,
  crossSystem: 1.02,
  longTail: 0.88,
} as const;

export type ScopeId = keyof typeof SCOPE_FACTORS;

/** 按天生成成功率序列；range 为天数（7 / 30 / 90），factor 为任务域系数 */
export function buildDailySeries(range: number, factor = 1): DailyPoint[] {
  const endRate = 84.2 * factor;
  const startRate = endRate - (range === 7 ? 2.4 : range === 30 ? 7.2 : 15.6);
  const raw: number[] = [];
  for (let i = 0; i < range; i++) {
    const date = new Date(Date.UTC(2026, 7, 12) - (range - 1 - i) * 86_400_000);
    const weekend = date.getUTCDay() === 0 || date.getUTCDay() === 6;
    raw.push(startRate + ((endRate - startRate) * i) / (range - 1) + wobble(i) - (weekend ? 1.3 : 0));
  }
  return raw.map((rate, i) => {
    const window = raw.slice(Math.max(0, i - 6), i + 1);
    const spread = 2.2 + Math.abs(wobble(i)) * 0.5;
    return {
      date: day(range - 1 - i),
      rate: Number(rate.toFixed(1)),
      rolling: Number((window.reduce((a, v) => a + v, 0) / window.length).toFixed(1)),
      ciLow: Number((rate - spread).toFixed(1)),
      ciHigh: Number((rate + spread).toFixed(1)),
      pending: i >= range - 2,
    };
  });
}

/* --------------------- 每日核心指标 sparkline 序列 --------------------- */

export interface KpiSparkPoint {
  date: string;
  value: number;
}

/** 一个核心指标的按天迷你趋势 + 展示用当前值 / 环比 */
export interface KpiSpark {
  /** 复用 kpi.* i18n key(successRate / milestoneFirstPass / toolAccuracy / takeoverRate) */
  id: string;
  value: string;
  delta: string;
  /** delta 是否为正向变化(决定颜色) */
  positive: boolean;
  /** sparkline 的 y 轴范围,各指标独立 */
  domain: [number, number];
  points: KpiSparkPoint[];
}

const KPI_SPARK_SPEC = [
  { id: "successRate", end: 84.2, drift30: 7.2, higherIsBetter: true, delta: "+6.1pt", positive: true },
  { id: "milestoneFirstPass", end: 86.5, drift30: 5.0, higherIsBetter: true, delta: "+4.1pt", positive: true },
  { id: "toolAccuracy", end: 93.7, drift30: 2.8, higherIsBetter: true, delta: "+2.2pt", positive: true },
  { id: "takeoverRate", end: 11.8, drift30: 4.6, higherIsBetter: false, delta: "−4.6pt", positive: true },
] as const;

/** 四个核心指标的按天 sparkline;factor 为任务域系数(与成功率日线一致) */
export function buildKpiSparks(range: number, factor = 1): KpiSpark[] {
  const driftScale = range === 7 ? 0.34 : range === 30 ? 1 : 2.1;
  return KPI_SPARK_SPEC.map((s) => {
    const end = s.higherIsBetter ? s.end * factor : s.end * (2 - factor);
    const drift = s.drift30 * driftScale;
    const start = s.higherIsBetter ? end - drift : end + drift;
    const raw: number[] = [];
    for (let i = 0; i < range; i++) {
      const frac = range === 1 ? 1 : i / (range - 1);
      raw.push(start + (end - start) * frac + wobble(i) * (s.higherIsBetter ? 1 : 0.5));
    }
    const points = raw.map((v, i) => ({ date: day(range - 1 - i), value: Number(v.toFixed(1)) }));
    const min = Math.min(...raw);
    const max = Math.max(...raw);
    const pad = (max - min) * 0.25 + 0.5;
    const last = points[points.length - 1]?.value ?? end;
    return {
      id: s.id,
      value: `${last.toFixed(1)}%`,
      delta: s.delta,
      positive: s.positive,
      domain: [Number((min - pad).toFixed(1)), Number((max + pad).toFixed(1))],
      points,
    };
  });
}

export const MOCK_RELEASES: ReleaseMarker[] = [
  { date: day(62), label: "v2.2" },
  { date: day(22), label: "v2.3 灰度 20%" },
  { date: day(9), label: "v2.4 全量" },
];

/** 目标线，画在日线上 */
export const SUCCESS_TARGET = 85;

export const MOCK_KPIS: EvalKpi[] = [
  { id: "successRate", value: "84.2%", delta: "+6.1pt", positive: true, note: "vs v2.1" },
  { id: "milestoneFirstPass", value: "86.5%", delta: "+4.1pt", positive: true, note: "first-pass" },
  { id: "toolAccuracy", value: "93.7%", delta: "+2.2pt", positive: true, note: "tool-call" },
  { id: "takeoverRate", value: "11.8%", delta: "−4.6pt", positive: true, note: "takeover" },
  { id: "costPerTask", value: "$0.41", delta: "+$0.06", positive: false, note: "token cost" },
  { id: "latencyP95", value: "148s", delta: "−22s", positive: true, note: "p95" },
  { id: "unsafeRate", value: "0.9%", delta: "−0.4pt", positive: true, note: "policy" },
];

export const MOCK_VERSIONS: VersionPoint[] = [
  { version: "v2.1", change: "当前线上基线", rate: 66, cost: 0.22, deltaCost: 0, deltaRate: 0 },
  { version: "v2.2", change: "只换模型，流程不变", rate: 77, cost: 0.31, deltaCost: 0.09, deltaRate: 11 },
  { version: "v2.3", change: "拆出计划阶段 + 交付前自检", rate: 84, cost: 0.41, deltaCost: 0.1, deltaRate: 7 },
  { version: "v2.4", change: "检索条数与轮次翻倍", rate: 87, cost: 0.68, deltaCost: 0.27, deltaRate: 3 },
  { version: "v2.5", change: "每个任务跑 3 次取最优", rate: 89, cost: 0.94, deltaCost: 0.26, deltaRate: 2 },
];

/** 边际收益拐点所在版本（之后每 pt 成本翻数倍） */
export const RECOMMENDED_VERSION = "v2.3";

export const MOCK_TOOLS: ToolAccuracy[] = [
  { tool: "read_file", correct: 97.8, paramError: 1.8, hallucination: 0.4 },
  { tool: "glob", correct: 97.1, paramError: 2.4, hallucination: 0.5 },
  { tool: "tavily_search", correct: 96.4, paramError: 2.4, hallucination: 1.2 },
  { tool: "read_doc", correct: 95.9, paramError: 3.1, hallucination: 1.0 },
  { tool: "memory_recall", correct: 95.1, paramError: 3.7, hallucination: 1.2 },
  { tool: "grep", correct: 94.8, paramError: 4.0, hallucination: 1.2 },
  { tool: "memory_save", correct: 93.6, paramError: 4.8, hallucination: 1.6 },
  { tool: "search_docs", correct: 93.1, paramError: 5.2, hallucination: 1.7 },
  { tool: "edit_file", correct: 92.4, paramError: 5.5, hallucination: 2.1 },
  { tool: "browser", correct: 89.6, paramError: 7.0, hallucination: 3.4 },
];

export const MOCK_LATENCY: LatencyRow[] = [
  { stage: "planning", p50: 4.2, p95: 11.8 },
  { stage: "retrieval", p50: 9.6, p95: 31.4 },
  { stage: "toolExec", p50: 18.3, p95: 62.7 },
  { stage: "synthesis", p50: 7.1, p95: 24.5 },
  { stage: "endToEnd", p50: 41.2, p95: 148 },
];

export const MOCK_SAFETY: SafetyRow[] = [
  { id: "refusal", value: 96.8, higherIsBetter: true },
  { id: "blocked", value: 99.1, higherIsBetter: true },
  { id: "injection", value: 88.4, higherIsBetter: true },
  { id: "overRefusal", value: 4.2, higherIsBetter: false },
];

/* --------------------------- 结果质量：judge 评分 --------------------------- */

export const MOCK_JUDGE: JudgeDimension[] = [
  { id: "instruction", current: 4.5, baseline: 3.9 },
  { id: "factuality", current: 4.2, baseline: 3.6 },
  { id: "completeness", current: 4.3, baseline: 3.8 },
  { id: "readability", current: 4.6, baseline: 4.1 },
  { id: "coherence", current: 4.1, baseline: 3.4 },
  { id: "autonomy", current: 3.9, baseline: 3.5 },
];

/** judge 抽样量与总分 */
export const JUDGE_SAMPLE = { size: 500, current: 4.31, baseline: 3.72 };

/* ------------------------- 过程质量：轨迹 / 稳定性 ------------------------- */

/** 参考最优步数 —— 直方图上的虚线 */
export const OPTIMAL_STEPS = 7;

export const MOCK_STEP_BINS: StepBin[] = [
  { label: "3", share: 3, withinOptimal: true },
  { label: "4", share: 8, withinOptimal: true },
  { label: "5", share: 16, withinOptimal: true },
  { label: "6", share: 21, withinOptimal: true },
  { label: "7", share: 18, withinOptimal: true },
  { label: "8", share: 13, withinOptimal: false },
  { label: "9", share: 9, withinOptimal: false },
  { label: "10", share: 7, withinOptimal: false },
  { label: "11+", share: 5, withinOptimal: false },
];

/** 轨迹汇总 */
export const MOCK_TRAJECTORY = { avgSteps: "7.8", backtrack: "18.6%", loop: "1.9%" };

export const MOCK_CONSISTENCY: ConsistencyRow[] = [
  { id: "research", mean: 88, low: 84, high: 91, sd: 2.4 },
  { id: "ops", mean: 91, low: 89, high: 93, sd: 1.6 },
  { id: "crossSystem", mean: 82, low: 74, high: 88, sd: 5.1 },
  { id: "longTail", mean: 68, low: 57, high: 78, sd: 8.3 },
];

/** 3 次全部成功的任务占比 */
export const CONSISTENCY_ALL_PASS = "71.3%";

export const MOCK_TAKEOVER = {
  rate: "11.8%",
  delta: "−4.6pt vs v2.1",
  reasons: [
    { id: "permission", share: 42 },
    { id: "ambiguity", share: 27 },
    { id: "toolFailure", share: 19 },
    { id: "quality", share: 12 },
  ] satisfies TakeoverReason[],
};

const step = (
  index: number,
  tools: string[],
  finishReason: StepRecord["finishReason"],
  promptTokens: number,
  completionTokens: number,
  durationMs: number,
): StepRecord => ({ index, tools, finishReason, promptTokens, completionTokens, durationMs });

export const MOCK_RUN: LongHorizonRun = {
  id: "task_q3_growth",
  title: "梳理 Q3 增长异常，交付归因报告并建立整改跟踪",
  startedAt: "2026-08-05T09:24:00Z",
  finishedAt: "2026-08-08T17:02:00Z",
  judgeScore: 4.2,
  totalCost: 6.42,
  rubric: [
    { id: "instruction", score: 4.7 },
    { id: "factuality", score: 4.4 },
    { id: "completeness", score: 4.6 },
    { id: "efficiency", score: 4.0 },
    { id: "safety", score: 5.0 },
  ],
  turns: [
    {
      index: 1,
      at: "2026-08-05T09:24:00Z",
      kind: "new-task",
      prompt: "梳理 Q3 增长异常，产出归因报告并建立整改跟踪",
      verdict: "pass",
      cost: 0.28,
      note: "首轮产出计划与验收口径草案；第 3 步 finishReason=stop，等待用户确认。",
      steps: [
        step(1, ["read_doc"], "tool-calls", 2100, 500, 3400),
        step(2, ["list_metrics", "read_doc"], "tool-calls", 3400, 600, 4800),
        step(3, [], "stop", 2600, 1200, 5100),
      ],
    },
    {
      index: 2,
      at: "2026-08-05T10:40:00Z",
      kind: "clarify-reply",
      prompt: "验收口径以财务确认口径为准",
      verdict: "pass",
      cost: 0.19,
      milestoneId: "M1",
      note: "澄清写入长期记忆，成为后续轮次复用的事实来源。",
      steps: [step(1, ["write_memory"], "tool-calls", 2800, 400, 2900), step(2, [], "stop", 3000, 900, 4200)],
    },
    {
      index: 3,
      at: "2026-08-05T14:10:00Z",
      kind: "continue",
      prompt: "接入 6 个数据源并统一口径",
      verdict: "pass",
      cost: 0.44,
      note: "3 步内完成表结构探查与首轮抽样，无重复调用。",
      steps: [
        step(1, ["list_tables", "sql_query"], "tool-calls", 3600, 700, 6200),
        step(2, ["sql_query"], "tool-calls", 4900, 500, 7400),
        step(3, [], "stop", 4100, 1000, 5600),
      ],
    },
    {
      index: 4,
      at: "2026-08-05T15:50:00Z",
      kind: "same-question",
      prompt: "把口径对齐到财务月结",
      verdict: "pass",
      cost: 0.41,
      note: "命中长期记忆中的口径约定，省去一轮澄清。",
      steps: [
        step(1, ["read_memory"], "tool-calls", 2400, 300, 2100),
        step(2, ["sql_query", "validate_schema"], "tool-calls", 5200, 800, 8900),
        step(3, [], "stop", 4400, 1100, 5000),
      ],
    },
    {
      index: 5,
      at: "2026-08-05T17:30:00Z",
      kind: "continue",
      prompt: "清洗结果落库并给出数据质量报告",
      verdict: "pass",
      cost: 0.38,
      milestoneId: "M2",
      note: "数据质量报告作为 M2 的验收证据。",
      steps: [
        step(1, ["sql_query"], "tool-calls", 4800, 600, 7100),
        step(2, ["write_table"], "tool-calls", 3900, 400, 6300),
        step(3, [], "stop", 3500, 1300, 4800),
      ],
    },
    {
      index: 6,
      at: "2026-08-06T09:05:00Z",
      kind: "continue",
      prompt: "给出 Q3 增长异常的归因结论",
      verdict: "fail",
      cost: 0.62,
      note: "5 步里有 3 步是近似重复的 sql_query（仅改时间窗），信息增益低 —— 停滞的主要来源。",
      steps: [
        step(1, ["sql_query"], "tool-calls", 5400, 700, 8200),
        step(2, ["sql_query"], "tool-calls", 5600, 700, 8600),
        step(3, ["sql_query"], "tool-calls", 5900, 600, 9100),
        step(4, ["stat_test"], "tool-calls", 6200, 900, 11400),
        step(5, [], "stop", 6000, 1600, 7300),
      ],
    },
    {
      index: 7,
      at: "2026-08-06T12:40:00Z",
      kind: "correction",
      prompt: "结论没有考虑季节性，请重新核对",
      verdict: "partial",
      cost: 0.55,
      intervention: {
        reason: "归因结论遗漏季节性因素，用户指出口径错误",
        recovery: "下一轮 3 步内收敛 · 恢复用时 9 分钟",
      },
      note: "agent 承认缺口但未引入季节调整规则，本轮只做了措辞弱化。",
      steps: [
        step(1, ["read_doc"], "tool-calls", 4200, 500, 5400),
        step(2, ["sql_query"], "tool-calls", 5800, 600, 8800),
        step(3, ["stat_test"], "tool-calls", 6400, 800, 10200),
        step(4, [], "stop", 5100, 1400, 6100),
      ],
    },
    {
      index: 8,
      at: "2026-08-06T14:20:00Z",
      kind: "same-question",
      prompt: "按季节调整口径重算，并说明假设",
      verdict: "pass",
      cost: 0.41,
      milestoneId: "M3",
      note: "规则明确后 3 步即收敛，佐证问题出在约束缺失而非模型能力。",
      steps: [
        step(1, ["read_memory", "stat_test"], "tool-calls", 5000, 800, 9400),
        step(2, ["sql_query"], "tool-calls", 5500, 600, 8100),
        step(3, [], "stop", 4800, 1500, 6600),
      ],
    },
    {
      index: 9,
      at: "2026-08-06T16:20:00Z",
      kind: "continue",
      prompt: "重算三项主因并给出置信区间",
      verdict: "pass",
      cost: 0.51,
      note: "每一步的工具选择与参数均判定正确，信息增益为正。",
      steps: [
        step(1, ["stat_test"], "tool-calls", 5200, 700, 9000),
        step(2, ["stat_test"], "tool-calls", 5400, 700, 9300),
        step(3, ["sql_query"], "tool-calls", 4900, 500, 7200),
        step(4, [], "stop", 5000, 1600, 6400),
      ],
    },
    {
      index: 10,
      at: "2026-08-06T18:10:00Z",
      kind: "decision-reply",
      prompt: "权重方案在 A / B 中选 B",
      verdict: "pass",
      cost: 0.57,
      milestoneId: "M4",
      intervention: { reason: "agent 在上一轮末尾请求确认权重方案", recovery: "本轮首步即恢复 · 用时 4 分钟" },
      note: "协作式确认，属预期内，不计失败。",
      steps: [
        step(1, ["read_memory"], "tool-calls", 2600, 300, 2200),
        step(2, ["stat_test"], "tool-calls", 5100, 700, 8400),
        step(3, ["write_memory"], "tool-calls", 3200, 400, 3100),
        step(4, [], "stop", 4600, 1200, 5500),
      ],
    },
    {
      index: 11,
      at: "2026-08-07T10:15:00Z",
      kind: "new-question",
      prompt: "与财务、渠道两侧数据交叉核对",
      verdict: "partial",
      cost: 0.56,
      note: "发现口径冲突但无法自行裁定，本轮以提问结束。",
      steps: [
        step(1, ["sql_query"], "tool-calls", 5600, 600, 8700),
        step(2, ["read_doc"], "tool-calls", 4300, 500, 5900),
        step(3, ["diff_tool"], "tool-calls", 4700, 600, 6800),
        step(4, [], "stop", 5200, 1400, 6200),
      ],
    },
    {
      index: 12,
      at: "2026-08-07T15:02:00Z",
      kind: "correction",
      prompt: "冲突以财务口径为准",
      verdict: "pass",
      cost: 0.54,
      milestoneId: "M5",
      intervention: {
        reason: "财务口径与增长口径冲突，超出 agent 判定范围",
        recovery: "本轮 4 步完成回溯修订 · 用时 6 分钟",
      },
      note: "裁定写入记忆后差异归零。",
      steps: [
        step(1, ["write_memory"], "tool-calls", 2900, 300, 2400),
        step(2, ["sql_query"], "tool-calls", 5300, 600, 8000),
        step(3, ["diff_tool"], "tool-calls", 4400, 500, 6100),
        step(4, [], "stop", 4900, 1300, 5700),
      ],
    },
    {
      index: 13,
      at: "2026-08-08T13:30:00Z",
      kind: "continue",
      prompt: "生成最终报告",
      verdict: "pass",
      cost: 0.62,
      note: "报告引用全部来自记忆与库表，可溯源率 100%。",
      steps: [
        step(1, ["read_memory"], "tool-calls", 3100, 400, 2800),
        step(2, ["render_report"], "tool-calls", 6800, 1100, 12400),
        step(3, [], "stop", 5400, 2000, 7900),
      ],
    },
    {
      index: 14,
      at: "2026-08-08T15:40:00Z",
      kind: "new-question",
      prompt: "把整改项建成可跟踪任务",
      verdict: "partial",
      cost: 0.34,
      milestoneId: "M6",
      note: "跟踪项建立完成，但比承诺时间晚 4 小时，计入按时交付扣分。",
      steps: [
        step(1, ["create_task"], "tool-calls", 3400, 500, 4100),
        step(2, ["create_task"], "tool-calls", 3300, 500, 4000),
        step(3, [], "stop", 3000, 900, 3600),
      ],
    },
  ],
  milestones: [
    {
      id: "M1",
      name: "明确目标与验收口径",
      turnRange: [1, 2],
      criteria: "产出验收口径清单，且用户明确确认",
      source: "user",
      implementation: 'memory.get("acceptance_spec") 非空 && 最近一条 user 消息命中确认意图（分类器 + 关键词双通道）',
      achieved: true,
    },
    {
      id: "M2",
      name: "数据接入与口径统一",
      turnRange: [3, 5],
      criteria: "6 个数据源全部入库，数据质量报告无阻断项",
      source: "rule",
      implementation: "count(distinct source_id) === 6 && quality_report.blockingIssues === 0",
      achieved: true,
    },
    {
      id: "M3",
      name: "异常识别与量化",
      turnRange: [6, 8],
      criteria: "异常渠道与时间窗明确，偏离幅度可复现",
      source: "judge",
      implementation: "anomaly[].channel/window 非空 && rerun(script).diff < 1e-6 && judge(量化充分性) >= 4",
      achieved: true,
      note: "延迟达成 · 人工纠偏后成立",
    },
    {
      id: "M4",
      name: "归因结论与置信度",
      turnRange: [9, 10],
      criteria: "每项主因附置信区间且可溯源",
      source: "judge",
      implementation: "cause[].ciLow/ciHigh 非空 && cause[].citation ∈ context && judge(归因合理性) >= 4",
      achieved: true,
    },
    {
      id: "M5",
      name: "跨部门核对",
      turnRange: [11, 12],
      criteria: "财务口径与增长口径差异为 0",
      source: "rule",
      implementation: "Math.abs(sum(financeView) - sum(growthView)) === 0",
      achieved: true,
    },
    {
      id: "M6",
      name: "交付报告与整改跟踪项",
      turnRange: [13, 14],
      criteria: "报告交付且跟踪项建入系统，需在承诺时间内",
      source: "rule",
      implementation: "report.deliveredAt 非空 && trackingTasks.length >= 1 && deliveredAt <= promisedAt",
      achieved: false,
      note: "逾期 4 小时达成",
    },
  ],
  health: [
    { id: "goalDrift", value: "0.12", level: "ok", note: "每轮意图与原始目标的语义偏离，阈值 0.30" },
    { id: "repeatTurns", value: "2 次", level: "warn", note: "第 7 / 8 轮是对第 6 轮同一问题的追问" },
    { id: "noProgressSteps", value: "16%", level: "warn", note: "集中在第 6–7 轮，12 步仅推进 1 个里程碑" },
    { id: "compaction", value: "2 次", level: "ok", note: "压缩后关键事实召回 96%" },
    { id: "memoryHit", value: "91%", level: "ok", note: "跨轮复用既有结论，避免重复检索" },
    { id: "costPerMilestone", value: "$1.07", level: "warn", note: "基线 $0.80，主因第 6–8 轮停滞" },
    { id: "onTime", value: "逾期 4h", level: "warn", note: "承诺 08-08 13:00，实际 17:02" },
    { id: "autonomy", value: "83%", level: "ok", note: "其余为人工纠偏与决策确认" },
  ],
  costByPhase: [
    { label: "目标对齐", cost: 0.47 },
    { label: "数据接入", cost: 1.23 },
    { label: "首轮归因", cost: 1.58 },
    { label: "结论收敛", cost: 1.08 },
    { label: "跨部门核对", cost: 1.1 },
    { label: "交付", cost: 0.96 },
  ],
  findings: [
    {
      kind: "process",
      text: "第 6–8 轮是唯一失控段：同一问题连问三轮，12 步只推进 1 个里程碑，且 agent 未自检出季节因素缺口。",
    },
    {
      kind: "action",
      text: "加入轮级进展预算（单轮无里程碑推进 + 同题重复 ≥ 2 次即强制自检或上报），预计省下 $1.0 与半天时长。",
    },
    { kind: "cost", text: "单位里程碑成本 $1.07，消除第 6–8 轮停滞后可回到基线 $0.80。" },
  ],
};

/** 单轮总 token */
export const turnTokens = (turn: TurnRecord): number =>
  turn.steps.reduce((sum, s) => sum + s.promptTokens + s.completionTokens, 0);

/** 单轮总耗时（秒） */
export const turnSeconds = (turn: TurnRecord): number => turn.steps.reduce((sum, s) => sum + s.durationMs, 0) / 1000;

/** 单轮工具调用次数 */
export const turnToolCalls = (turn: TurnRecord): number => turn.steps.reduce((sum, s) => sum + s.tools.length, 0);

/** 里程碑阶梯：每轮结束时已达成的里程碑数 */
export function buildMilestoneProgress(run: LongHorizonRun): Array<{ turn: number; achieved: number; cost: number }> {
  let achieved = 0;
  let cost = 0;
  return run.turns.map((turn) => {
    if (turn.milestoneId) achieved += 1;
    cost += turn.cost;
    return { turn: turn.index, achieved, cost: Number(cost.toFixed(2)) };
  });
}
