/**
 * Retrieval eval — recall@k for the ranked section search against a golden set of
 * realistic, COLLOQUIAL operator questions over a small Chinese knowledge base.
 *
 * The metric is section-level recall@k (does the correct section reach the ranked
 * top-k?), computed with the exact cross-document merge the agent's grep_docs uses
 * — deterministic and LLM-free. It does double duty: guards the ranking logic
 * against regressions, and quantifies the lexical ceiling (queries with little
 * character overlap are the honest misses that would motivate embeddings later).
 *
 * Queries are deliberately phrased UNLIKE the section headings (colloquial, with
 * synonyms) so this tests recall, not verbatim title matching.
 */

import { describe, expect, it } from "vitest";

import { parseOutline, rankSections } from "../knowledge-outline";

const HANDBOOK = `# 员工手册

## 1 入职
### 1.1 入职材料
新员工报到需提交身份证、学历证明、银行卡复印件，并签署劳动合同。
### 1.2 试用期
试用期为三个月，期间双方均可提前三日通知解除。

## 2 考勤与假期
### 2.1 上下班打卡
每日通过企业微信打卡，上午九点前签到，迟到超过三次计旷工一次。
### 2.2 请假流程
请事假需提前一天在系统提交申请，病假凭医院证明当天补交。
### 2.3 年假
入职满一年享有五天带薪年假，未休部分年底清零。

## 3 差旅
### 3.1 餐饮补助
出差期间伙食补贴按每人每日一百元标准发放，无需提供发票。
### 3.2 交通补助
市内打车与公共交通凭票实报实销，跨城高铁默认二等座。
### 3.3 住宿标准
一线城市住宿每晚上限五百元，其余城市三百元。

## 4 信息安全
### 4.1 保密义务
员工不得对外披露客户名单、源代码与财务数据。
### 4.2 设备管理
公司发放的笔记本电脑离职时须归还，遗失需照价赔偿。
`;

const REIMBURSEMENT = `# 报销制度

## 1 报销流程
所有费用先在系统填写报销单，经直属主管审批后由财务打款。

## 2 提交时限
费用发生后须在三十天内提交报销单，逾期不予受理。

## 3 费用额度
单笔招待费不得超过八百元，超过需分管副总额外审批。

## 4 发票要求
报销必须提供增值税发票，收据与小票不作为有效凭证。
`;

// ── Manufacturing set — converted-scan shape: page anchors, HTML + GFM tables,
// part numbers / grades / thread specs that must match as whole identifiers. ──

const SMT_SOP = `<!-- page:1 -->
# SMT 回流焊作业指导书
## 1 目的与范围
本指导书适用于 SMT 产线回流焊工序。
## 2 设备与材料
使用 SAC305 无铅锡膏，钢网厚度 0.12 mm。

<!-- page:2 -->
## 3 作业步骤
### 3.1 温度曲线设定
预热区升温速率 1–3 ℃/s，恒温区 150–180 ℃ 保持 60–120 s，回流区峰值温度 235–245 ℃。
### 3.2 炉温测试
每班开线前使用测温板测试一次，记录于《炉温测试记录表》。
<table><tr><th>测温点</th><th>峰值(℃)</th><th>TAL(s)</th></tr><tr><td>TC1 板边</td><td>241</td><td>62</td></tr><tr><td>TC2 BGA 底部</td><td>236</td><td>48</td></tr></table>

<!-- page:3 -->
## 4 质量要求
焊点应光亮饱满，不得有桥连、虚焊、锡珠。BGA 焊点按 IPC-A-610 Class 2 验收，X-Ray 抽检比例 5%。
## 5 异常处理
炉温超出规定范围时立即停线，通知工艺工程师。
`;

const TORQUE_SPEC = `<!-- page:1 -->
# 总装线螺栓拧紧规范
## 1 适用范围
适用于 A200 系列总装线 8.8 级螺栓，钢制被连接件，干态装配。

<!-- page:7 -->
## 4 拧紧要求
### 4.1 拧紧顺序
法兰螺栓按对角交叉顺序分两次拧紧，第一次拧至目标值的 50%。
### 4.2 拧紧扭矩
| 规格 | 扭矩(N·m) | 公差 | 工具 |
| --- | --- | --- | --- |
| M6 | 10 | ±10% | 电动定扭扳手 |
| M8 | 25 | ±10% | 电动定扭扳手 |
| M10 | 49 | ±10% | 拧紧枪 |
### 4.3 复检
拧紧后按 5% 比例使用表盘扭力扳手复检，记录于点检表。
`;

const INCOMING = `# 来料检验标准
## 1 抽样方案
按 GB/T 2828.1 一般检验水平 II，AQL 取 0.65。
## 2 铝型材检验
### 2.1 材质
牌号 6061-T6，抗拉强度不低于 260 MPa。
### 2.2 尺寸
壁厚公差 ±0.1 mm，长度公差 ±0.5 mm。
## 3 紧固件检验
### 3.1 螺纹
M8×1.25 螺纹使用通止规检验，止规不得旋入超过两牙。
## 4 不合格处理
不合格批次挂红牌隔离，由 MRB 评审。
`;

/** One mixed library — HR policies and plant documents compete in the same ranking. */
const DOCS = [
  { title: "员工手册", markdown: HANDBOOK },
  { title: "报销制度", markdown: REIMBURSEMENT },
  { title: "SMT 回流焊作业指导书", markdown: SMT_SOP },
  { title: "总装线螺栓拧紧规范", markdown: TORQUE_SPEC },
  { title: "来料检验标准", markdown: INCOMING },
].map((d) => ({ ...d, outline: parseOutline(d.markdown) }));

/** Mirror of knowledge-service.search: one corpus-wide ranking (shared IDF) across all visible docs. */
function rank(query: string, k: number) {
  return rankSections(DOCS, query, 8)
    .slice(0, k)
    .map((h) => ({ doc: DOCS[h.docIndex].title, title: h.title, snippet: h.snippet, page: h.page }));
}

interface Golden {
  q: string;
  doc: string;
  /** substring of the expected section heading */
  section: string;
}

const HR_GOLDEN: Golden[] = [
  { q: "出差吃饭能补多少钱", doc: "员工手册", section: "餐饮补助" },
  { q: "打车费怎么报销", doc: "员工手册", section: "交通补助" },
  { q: "住一晚报销上限是多少", doc: "员工手册", section: "住宿标准" },
  { q: "年假有几天", doc: "员工手册", section: "年假" },
  { q: "怎么请病假", doc: "员工手册", section: "请假流程" },
  { q: "迟到会怎样", doc: "员工手册", section: "上下班打卡" },
  { q: "打卡时间", doc: "员工手册", section: "上下班打卡" },
  { q: "新人报到要带什么材料", doc: "员工手册", section: "入职材料" },
  { q: "试用期多久", doc: "员工手册", section: "试用期" },
  { q: "离职电脑要还吗", doc: "员工手册", section: "设备管理" },
  { q: "客户数据要保密吗", doc: "员工手册", section: "保密义务" },
  { q: "报销单几天内要交", doc: "报销制度", section: "提交时限" },
  { q: "报销走什么流程", doc: "报销制度", section: "报销流程" },
  { q: "招待费上限多少", doc: "报销制度", section: "费用额度" },
  { q: "小票能报销吗", doc: "报销制度", section: "发票要求" },
];

const PLANT_GOLDEN: Golden[] = [
  { q: "M8 螺栓扭矩多少", doc: "总装线螺栓拧紧规范", section: "拧紧扭矩" },
  { q: "M8×1.25 螺纹怎么检验", doc: "来料检验标准", section: "螺纹" },
  { q: "6061-T6 抗拉强度要求", doc: "来料检验标准", section: "材质" },
  { q: "回流焊峰值温度", doc: "SMT 回流焊作业指导书", section: "温度曲线" },
  { q: "测温板多久测一次", doc: "SMT 回流焊作业指导书", section: "炉温测试" },
  { q: "焊点验收标准是什么", doc: "SMT 回流焊作业指导书", section: "质量要求" },
  { q: "BGA X-Ray 抽检比例", doc: "SMT 回流焊作业指导书", section: "质量要求" },
  { q: "炉温异常怎么办", doc: "SMT 回流焊作业指导书", section: "异常处理" },
  { q: "锡膏用什么型号", doc: "SMT 回流焊作业指导书", section: "设备与材料" },
  { q: "螺栓拧紧顺序", doc: "总装线螺栓拧紧规范", section: "拧紧顺序" },
  { q: "拧完要复检吗", doc: "总装线螺栓拧紧规范", section: "复检" },
  { q: "AQL 取多少", doc: "来料检验标准", section: "抽样方案" },
  { q: "不合格来料怎么处理", doc: "来料检验标准", section: "不合格处理" },
  { q: "铝型材壁厚公差", doc: "来料检验标准", section: "尺寸" },
];

const hitAt = (g: Golden, k: number): boolean =>
  rank(g.q, k).some((h) => h.doc === g.doc && h.title.includes(g.section));

function report(name: string, golden: Golden[]) {
  const recall = (k: number) => golden.filter((g) => hitAt(g, k)).length / golden.length;
  const r = { r1: recall(1), r3: recall(3), r5: recall(5) };
  const missAt3 = golden.filter((g) => !hitAt(g, 3)).map((g) => g.q);
  // Visible in the vitest output — this is the eval report, not just a pass/fail.
  console.log(
    `\n[knowledge recall · ${name}] @1=${r.r1.toFixed(2)}  @3=${r.r3.toFixed(2)}  @5=${r.r5.toFixed(2)}  (n=${golden.length})` +
      (missAt3.length ? `\n  misses@3: ${missAt3.join(" · ")}` : "\n  misses@3: none"),
  );
  return r;
}

describe("knowledge retrieval eval — recall@k", () => {
  // Thresholds: conservative floors that guard the ranking without rigging a
  // perfect score. Lexical retrieval has a real ceiling on pure synonyms — if a
  // future change pushes recall below these, investigate before lowering them.
  it("HR policies (colloquial questions)", () => {
    const r = report("hr", HR_GOLDEN);
    expect(r.r3).toBeGreaterThanOrEqual(0.8);
    expect(r.r5).toBeGreaterThanOrEqual(0.9);
    expect(r.r1).toBeGreaterThanOrEqual(0.8);
  });

  it("plant documents (codes, tables, colloquial questions)", () => {
    const r = report("plant", PLANT_GOLDEN);
    expect(r.r3).toBeGreaterThanOrEqual(0.9);
    expect(r.r1).toBeGreaterThanOrEqual(0.8);
  });
});

describe("knowledge retrieval — hit shape", () => {
  it("a GFM table-row hit carries its header and the original page", () => {
    const [top] = rank("M8 螺栓扭矩多少", 1);
    expect(top.snippet).toBe("规格 | 扭矩(N·m) | 公差 | 工具 → M8 | 25 | ±10% | 电动定扭扳手");
    expect(top.page).toBe(7);
  });

  it("an HTML table hit is flattened to header → matching row", () => {
    const hit = rank("TC2 BGA 底部 峰值", 3).find((h) => h.title.includes("炉温测试"));
    expect(hit?.snippet).toBe("测温点 | 峰值(℃) | TAL(s) → TC2 BGA 底部 | 236 | 48");
    expect(hit?.page).toBe(2);
  });

  it("a whole part number outranks documents that only share its parts", () => {
    const [top] = rank("M8×1.25", 1);
    expect(top.doc).toBe("来料检验标准");
  });
});
