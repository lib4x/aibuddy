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

import { parseOutline, searchSections } from "../knowledge-outline";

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

const DOCS = [
  { title: "员工手册", markdown: HANDBOOK, outline: parseOutline(HANDBOOK) },
  { title: "报销制度", markdown: REIMBURSEMENT, outline: parseOutline(REIMBURSEMENT) },
];

/** Mirror of knowledge-service.grep's cross-document merge + global ranking. */
function rank(query: string, k: number): { doc: string; title: string }[] {
  const scored = DOCS.flatMap((d) =>
    searchSections(d.markdown, d.outline, query, 8).map((h) => ({ doc: d.title, title: h.title, score: h.score })),
  );
  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, k).map(({ doc, title }) => ({ doc, title }));
}

interface Golden {
  q: string;
  doc: string;
  /** substring of the expected section heading */
  section: string;
}

const GOLDEN: Golden[] = [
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

const hitAt = (g: Golden, k: number): boolean =>
  rank(g.q, k).some((h) => h.doc === g.doc && h.title.includes(g.section));

function recallAt(k: number): number {
  return GOLDEN.filter((g) => hitAt(g, k)).length / GOLDEN.length;
}

describe("knowledge retrieval eval — recall@k", () => {
  it("reports recall@1 / @3 / @5 and lists misses", () => {
    const r1 = recallAt(1);
    const r3 = recallAt(3);
    const r5 = recallAt(5);
    const missAt3 = GOLDEN.filter((g) => !hitAt(g, 3)).map((g) => g.q);

    // Visible in the vitest output — this is the eval report, not just a pass/fail.
    console.log(
      `\n[knowledge recall] @1=${r1.toFixed(2)}  @3=${r3.toFixed(2)}  @5=${r5.toFixed(2)}  (n=${GOLDEN.length})` +
        (missAt3.length ? `\n  misses@3: ${missAt3.join(" · ")}` : "\n  misses@3: none"),
    );

    // Thresholds: conservative floors that guard the ranking without rigging a
    // perfect score. Lexical retrieval has a real ceiling on pure synonyms — if a
    // future change pushes recall below these, investigate before lowering them.
    expect(r3).toBeGreaterThanOrEqual(0.8);
    expect(r5).toBeGreaterThanOrEqual(0.9);
    expect(r1).toBeGreaterThanOrEqual(0.5);
  });
});
