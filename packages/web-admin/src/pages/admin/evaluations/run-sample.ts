/**
 * 单任务（长程）评估视图的示例数据 —— 仅用于演示评估口径。
 *
 * 真实数据还不具备：里程碑 spec、轮次类型（纠偏/澄清）、judge rubric 都未落库（见
 * docs/admin-evaluation-metrics.zh-CN.md 的分期）。总览视图已接真实聚合接口，不再使用本文件。
 */

export type Verdict = "pass" | "partial" | "fail" | "takeover";
export type MetricSource = "rule" | "judge" | "user" | "sample";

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
