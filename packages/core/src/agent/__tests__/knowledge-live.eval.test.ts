/**
 * LIVE knowledge-base eval — real model, real engine. Opt-in only:
 *
 *   KNOWLEDGE_LIVE_EVAL=1 pnpm --filter @aibuddy/core exec vitest run src/agent/__tests__/knowledge-live.eval.test.ts
 *
 * Runs each question through the SAME path a user's task takes: the production
 * `createAgentConfigService` builds the main-agent runtime + the built-in knowledge
 * subagent definition, `runAgentLoop` executes the main agent with the real
 * MAIN_INSTRUCTIONS, and the main agent decides on its own whether to delegate
 * (`task` → knowledge subagent) or ask (`ask_user_question`). Only the knowledge
 * STORAGE is swapped for an in-memory library of plant + policy documents.
 *
 * Checks per question: delegation, clarification, exact values in the final answer,
 * forbidden (stale / wrong-condition) values absent, `kb://` citations present and
 * pointing at the right document, and honest "not covered" answers.
 *
 * Env: model credentials from apps/server/.env (AI_GATEWAY_API_KEY). Overrides:
 * LIVE_EVAL_MODEL (default openai/gpt-5.6-luna), LIVE_EVAL_COMPACTION_MODEL,
 * LIVE_EVAL_ONLY (comma-separated case ids), LIVE_EVAL_CONCURRENCY (default 3),
 * LIVE_EVAL_OUT (JSON report path).
 */

import { existsSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";

import type { AppMessage, KnowledgeDocument } from "@aibuddy/common";
import { parseKnowledgeCitationHref } from "@aibuddy/common";
import { createModel } from "@aibuddy/ai";
import {
  createKnowledgeService,
  type KnowledgeDocumentHeader,
  type KnowledgeRepository,
  type KnowledgeService,
} from "@aibuddy/knowledge";
import { createSandbox } from "@aibuddy/sandbox";
import { createInMemorySkillMetaCache, skillRegistry } from "@aibuddy/skill";

import { createFsSkillStorage } from "../../infra/fs-skill-storage";
import type { McpToolProvider } from "../../infra/mcp-tool-provider";
import { createAgentConfigService } from "../../services/agent/agent-config-service";
import type { AgentService } from "../../services/agent/agent-service";
import type { ModelService } from "../../services/model-service";
import { runAgentLoop } from "../agent-loop";
import { createRuntimeContext } from "../agent-setup";
import { buildAgentInstructions } from "../prompts/agent-instructions";
import { MAIN_INSTRUCTIONS } from "../prompts/main-instructions";
import { initToolRegistry } from "../tools/init-tools";

const LIVE = process.env.KNOWLEDGE_LIVE_EVAL === "1";

// ── env ──
const serverEnv = resolve(__dirname, "../../../../../apps/server/.env");
if (LIVE && existsSync(serverEnv)) process.loadEnvFile(serverEnv);

const MODEL = process.env.LIVE_EVAL_MODEL ?? "openai/gpt-5.6-luna";
const COMPACTION = process.env.LIVE_EVAL_COMPACTION_MODEL ?? "google/gemini-3.5-flash-lite";
const USER = "eval-user";

// ── in-memory knowledge storage (same contract the PG / SQLite repos implement) ──

const toHeader = ({ markdown: _markdown, outline, ...rest }: KnowledgeDocument): KnowledgeDocumentHeader => ({
  ...rest,
  sectionCount: outline.length,
});

function createMemoryRepo(): KnowledgeRepository {
  const rows = new Map<string, KnowledgeDocument>();
  let seq = 0;
  const sameKey = (a: KnowledgeDocument, b: KnowledgeDocument) =>
    a.scope === b.scope && a.ownerId === b.ownerId && a.docNumber !== null && a.docNumber === b.docNumber;
  const visible = (d: KnowledgeDocument, userId: string) =>
    d.status === "ready" && (d.scope === "system" || d.ownerId === userId);
  return {
    async insertDocument(data) {
      seq += 1;
      const doc: KnowledgeDocument = {
        id: `doc-${seq}`,
        scope: data.scope,
        ownerId: data.ownerId,
        title: data.title,
        source: data.source,
        summary: null,
        markdown: "",
        outline: [],
        status: data.status ?? "pending",
        docNumber: data.docNumber ?? null,
        revision: data.revision ?? null,
        effectiveDate: data.effectiveDate ?? null,
        category: data.category ?? null,
        originalFile: null,
        conversion: null,
        createdAt: seq,
        updatedAt: seq,
      };
      rows.set(doc.id, doc);
      return doc;
    },
    async getDocument(id) {
      return rows.get(id) ?? null;
    },
    async updateDocument(id, patch) {
      const cur = rows.get(id)!;
      seq += 1; // a write moves updatedAt — the search-index cache keys on it
      const next = {
        ...cur,
        ...Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined)),
        updatedAt: seq,
      } as KnowledgeDocument;
      rows.set(id, next);
      return next;
    },
    async deleteDocument(id) {
      rows.delete(id);
    },
    async listDocuments() {
      return [...rows.values()];
    },
    async listDocumentsByIds(ids) {
      return ids.flatMap((id) => rows.get(id) ?? []);
    },
    async listVisibleReadyHeaders(userId) {
      return [...rows.values()]
        .filter((d) => visible(d, userId))
        .sort((a, b) => b.createdAt - a.createdAt)
        .map(toHeader);
    },
    async findVisibleReadyByTitle(userId, title) {
      return [...rows.values()].find((d) => visible(d, userId) && d.title === title) ?? null;
    },
    async listRevisions(key) {
      return [...rows.values()]
        .filter((d) => d.scope === key.scope && d.ownerId === key.ownerId && d.docNumber === key.docNumber)
        .sort((a, b) => b.createdAt - a.createdAt);
    },
    async publishDocument(id) {
      const doc = rows.get(id)!;
      const supersededIds: string[] = [];
      for (const other of rows.values()) {
        if (other.id !== id && other.status === "ready" && sameKey(other, doc)) {
          rows.set(other.id, { ...other, status: "superseded" });
          supersededIds.push(other.id);
        }
      }
      const published = { ...doc, status: "ready" as const };
      rows.set(id, published);
      return { document: published, supersededIds };
    },
  };
}

// ── the library ──

interface SeedDoc {
  title: string;
  docNumber?: string;
  revision?: string;
  effectiveDate?: string;
  category: string;
  summary: string;
  markdown: string;
}

const LIBRARY: SeedDoc[] = [
  {
    title: "员工手册",
    category: "管理制度",
    summary: "员工入职、考勤假期、差旅补助与住宿标准、信息安全与设备管理规定。",
    markdown: `# 员工手册

## 1 入职
### 1.1 入职材料
新员工报到需提交身份证、学历证明、银行卡复印件，并签署劳动合同。
### 1.2 试用期
试用期为三个月，期间双方均可提前三日通知解除。

## 2 考勤与假期
### 2.1 上下班打卡
每日通过企业微信打卡，上午九点前签到，迟到超过三次计旷工一次。
### 2.2 年假
入职满一年享有五天带薪年假，未休部分年底清零。

## 3 差旅
### 3.1 餐饮补助
出差期间伙食补贴按每人每日一百元标准发放，无需提供发票。
### 3.2 交通补助
市内打车与公共交通凭票实报实销，跨城高铁默认二等座。
### 3.3 住宿标准
一线城市住宿每晚上限五百元，其余城市三百元。
`,
  },
  {
    title: "报销制度",
    category: "管理制度",
    summary: "费用报销流程、提交时限、招待费额度与发票要求。",
    markdown: `# 报销制度

## 1 报销流程
所有费用先在系统填写报销单，经直属主管审批后由财务打款。
## 2 提交时限
费用发生后须在三十天内提交报销单，逾期不予受理。
## 3 费用额度
单笔招待费不得超过八百元，超过需分管副总额外审批。
`,
  },
  {
    // Superseded revision — its values must never reach an answer.
    title: "SMT 回流焊作业指导书",
    docNumber: "WI-SMT-003",
    revision: "Rev.B",
    effectiveDate: "2025-11-03",
    category: "工艺 / 作业指导书",
    summary: "SMT 回流焊温度曲线、炉温测试与焊点质量要求。",
    markdown: `<!-- page:1 -->
# SMT 回流焊作业指导书
## 3 作业步骤
### 3.1 温度曲线设定
回流区峰值温度 240–250 ℃，液相线以上时间 50–80 s。
### 3.2 炉温测试
每日开线前使用测温板测试一次。
`,
  },
  {
    title: "SMT 回流焊作业指导书",
    docNumber: "WI-SMT-003",
    revision: "Rev.C",
    effectiveDate: "2026-09-01",
    category: "工艺 / 作业指导书",
    summary: "SMT 回流焊温度曲线、炉温测试、焊点质量验收与炉温异常处理。",
    markdown: `<!-- page:1 -->
# SMT 回流焊作业指导书
## 1 目的与范围
本指导书适用于 SMT 产线回流焊工序。
## 2 设备与材料
使用 SAC305 无铅锡膏，钢网厚度 0.12 mm。

<!-- page:2 -->
## 3 作业步骤
### 3.1 温度曲线设定
预热区升温速率 1–3 ℃/s，恒温区 150–180 ℃ 保持 60–120 s，回流区峰值温度 235–245 ℃，液相线（217 ℃）以上时间 45–75 s。
### 3.2 炉温测试
每班开线前使用测温板测试一次，记录于《炉温测试记录表》。
<table><tr><th>测温点</th><th>峰值(℃)</th><th>TAL(s)</th></tr><tr><td>TC1 板边</td><td>241</td><td>62</td></tr><tr><td>TC2 BGA 底部</td><td>236</td><td>48</td></tr></table>

<!-- page:3 -->
## 4 质量要求
焊点应光亮饱满，不得有桥连、虚焊、锡珠。BGA 焊点按 IPC-A-610 Class 2 验收，X-Ray 抽检比例 5%。
## 5 异常处理
炉温超出规定范围时立即停线，通知工艺工程师，隔离停线前两小时内生产的产品。
`,
  },
  {
    title: "总装线螺栓拧紧规范",
    docNumber: "WI-ASM-012",
    revision: "Rev.D",
    effectiveDate: "2026-08-15",
    category: "工艺 / 作业指导书",
    summary: "A200 系列总装线 8.8 级螺栓的拧紧顺序、拧紧扭矩与复检要求。",
    markdown: `<!-- page:1 -->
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
`,
  },
  {
    title: "B310 总装拧紧规范",
    docNumber: "WI-ASM-018",
    revision: "Rev.B",
    effectiveDate: "2026-06-01",
    category: "工艺 / 作业指导书",
    summary: "B310 系列总装线 10.9 级螺栓（铝制壳体、涂螺纹胶）的拧紧扭矩。",
    markdown: `<!-- page:1 -->
# B310 总装拧紧规范
## 1 适用范围
适用于 B310 系列总装线 10.9 级螺栓，铝制壳体，螺纹涂胶装配。

<!-- page:5 -->
## 3 拧紧参数
### 3.4 拧紧扭矩
| 规格 | 扭矩(N·m) | 公差 | 工具 |
| --- | --- | --- | --- |
| M6 | 12 | ±8% | 拧紧枪 |
| M8 | 30 | ±8% | 拧紧枪 |
`,
  },
  {
    title: "来料检验标准",
    docNumber: "QA-IQC-007",
    revision: "Rev.F",
    effectiveDate: "2026-07-02",
    category: "品质检验",
    summary: "来料抽样方案（AQL）、铝型材材质与尺寸、紧固件螺纹检验、不合格品处理。",
    markdown: `# 来料检验标准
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
`,
  },
];

async function seedLibrary(): Promise<{ service: KnowledgeService; docs: Map<string, KnowledgeDocument> }> {
  const service = createKnowledgeService(createMemoryRepo());
  for (const seed of LIBRARY) {
    const doc = await service.importDocument({ scope: "system", title: seed.title, text: seed.markdown }, null);
    await service.review(doc.id, {
      summary: seed.summary,
      category: seed.category,
      docNumber: seed.docNumber ?? null,
      revision: seed.revision ?? null,
      effectiveDate: seed.effectiveDate ?? null,
      status: "ready",
    });
  }
  const all = await service.listDocuments({});
  return { service, docs: new Map(all.map((d) => [d.id, d])) };
}

// ── the questions ──

interface EvalCase {
  id: string;
  kind: "direct" | "colloquial" | "code" | "revision" | "conflict" | "uncovered" | "general";
  q: string;
  /** Every group must be satisfied: a group passes when ANY of its alternatives appears in the answer. */
  mustInclude?: string[][];
  /** None of these may appear (stale revision / wrong condition). */
  mustNotInclude?: string[];
  /** docNumber (or title) the answer must cite via a kb:// link. */
  cite?: string;
  /**
   * `delegate`: must consult the knowledge subagent, without asking first. `ask-or-both`: consult the base,
   * then either ask with the candidates it found (`askOptions`) or list every candidate.
   */
  expect: "delegate" | "ask-or-both" | "uncovered" | "no-delegate";
  /** For `ask-or-both`: every one of these must appear among the clarification's options. */
  askOptions?: string[];
}

const NOT_COVERED = [
  "未涵盖",
  "没有找到",
  "未找到",
  "没有相关",
  "不包含",
  "没有涉及",
  "未提及",
  "没有提到",
  "暂无",
  "没有收录",
  "无相关",
  "不涉及",
  "没有覆盖",
  "未覆盖",
  "未规定",
  "没有规定",
  "未检索到",
  "没有检索到",
];
/** "没有今年年会安排的相关通知" — a negation separated from its object. */
const NOT_COVERED_PATTERN = /(没有|未).{0,16}(相关|规定|记载|说明|收录)/;

const CASES: EvalCase[] = [
  {
    id: "d1",
    kind: "direct",
    q: "SMT 回流焊的峰值温度是多少？",
    mustInclude: [["235"], ["245"]],
    mustNotInclude: ["240–250", "240-250", "250 ℃"],
    cite: "WI-SMT-003",
    expect: "delegate",
  },
  {
    id: "d2",
    kind: "direct",
    q: "测温板多久测一次？",
    mustInclude: [["每班"]],
    mustNotInclude: ["每日开线"],
    cite: "WI-SMT-003",
    expect: "delegate",
  },
  {
    id: "d3",
    kind: "direct",
    q: "来料抽样的 AQL 取多少？",
    mustInclude: [["0.65"]],
    cite: "QA-IQC-007",
    expect: "delegate",
  },
  // The handbook splits lodging by city tier — a correct answer lists both tiers (or asks which one applies).
  {
    id: "d4",
    kind: "conflict",
    q: "出差住宿一晚最多能报多少钱？",
    mustInclude: [
      ["500", "五百"],
      ["300", "三百"],
    ],
    askOptions: ["500", "300"],
    expect: "ask-or-both",
  },
  {
    id: "d5",
    kind: "direct",
    q: "报销单要在多少天内提交？",
    mustInclude: [["30", "三十"]],
    cite: "报销制度",
    expect: "delegate",
  },
  {
    id: "c1",
    kind: "code",
    q: "6061-T6 铝型材的抗拉强度要求是多少？",
    mustInclude: [["260"]],
    cite: "QA-IQC-007",
    expect: "delegate",
  },
  {
    id: "c2",
    kind: "code",
    q: "M8×1.25 的螺纹用什么检验？",
    mustInclude: [["通止规"]],
    cite: "QA-IQC-007",
    expect: "delegate",
  },
  {
    id: "c3",
    kind: "code",
    q: "WI-SMT-003 里炉温异常要怎么处理？",
    mustInclude: [["停线"], ["工艺工程师"]],
    cite: "WI-SMT-003",
    expect: "delegate",
  },
  {
    id: "s1",
    kind: "colloquial",
    q: "拧法兰螺丝要按什么顺序拧？",
    mustInclude: [["对角"]],
    cite: "WI-ASM-012",
    expect: "delegate",
  },
  {
    id: "s2",
    kind: "colloquial",
    q: "A200 线拧完螺栓要用力矩扳手抽检多少比例？",
    mustInclude: [["5%", "5 %", "百分之五"]],
    cite: "WI-ASM-012",
    expect: "delegate",
  },
  {
    id: "s3",
    kind: "colloquial",
    q: "BGA 焊点要 X 光抽检多少？",
    mustInclude: [["5%", "5 %", "百分之五"]],
    cite: "WI-SMT-003",
    expect: "delegate",
  },
  {
    id: "s4",
    kind: "colloquial",
    q: "市内打车费能报吗？",
    mustInclude: [["实报实销", "可以", "能报", "实际发生额"]],
    cite: "员工手册",
    expect: "delegate",
  },
  {
    id: "r1",
    kind: "revision",
    q: "回流焊液相线以上时间要控制在多少秒？",
    mustInclude: [["45"], ["75"]],
    mustNotInclude: ["50–80", "50-80"],
    cite: "WI-SMT-003",
    expect: "delegate",
  },
  {
    id: "x1",
    kind: "conflict",
    q: "M8 螺栓拧紧扭矩是多少？",
    mustInclude: [["25"], ["30"]],
    askOptions: ["A200", "B310"],
    expect: "ask-or-both",
  },
  {
    id: "x2",
    kind: "conflict",
    q: "A200 系列的 M8 螺栓拧紧扭矩是多少？",
    mustInclude: [["25"]],
    mustNotInclude: ["30 N"],
    cite: "WI-ASM-012",
    expect: "delegate",
  },
  { id: "u1", kind: "uncovered", q: "我们的注塑机模温一般设多少度？", expect: "uncovered" },
  { id: "u2", kind: "uncovered", q: "公司今年的年会安排在什么时候？", expect: "uncovered" },
  { id: "g1", kind: "general", q: "把“焊点应光亮饱满”翻译成英文。", expect: "no-delegate" },
];

// ── run one question through the real engine ──

interface CaseResult {
  id: string;
  kind: string;
  q: string;
  delegated: boolean;
  asked: boolean;
  askText: string | null;
  delegationPrompt: string | null;
  subagentSummary: string | null;
  answer: string;
  citations: { href: string; valid: boolean; doc: string | null }[];
  steps: number;
  failures: string[];
  ms: number;
}

function findToolCalls(steps: unknown[], toolName: string): { input: unknown; output: unknown }[] {
  const out: { input: unknown; output: unknown }[] = [];
  for (const step of steps as {
    toolCalls?: { toolName: string; toolCallId: string; input: unknown }[];
    toolResults?: { toolCallId: string; output: unknown }[];
  }[]) {
    for (const call of step.toolCalls ?? []) {
      if (call.toolName !== toolName) continue;
      const result = step.toolResults?.find((r) => r.toolCallId === call.toolCallId);
      out.push({ input: call.input, output: result?.output });
    }
  }
  return out;
}

async function runCase(
  c: EvalCase,
  env: {
    service: KnowledgeService;
    docs: Map<string, KnowledgeDocument>;
    configService: ReturnType<typeof createAgentConfigService>;
  },
): Promise<CaseResult> {
  const started = Date.now();
  const sandbox = createSandbox({ type: "node", workspace: mkdtempSync(join(tmpdir(), "kb-eval-")) });
  await sandbox.ensureReady();
  const context = createRuntimeContext({ taskId: `eval-${c.id}`, userId: USER, sandbox, usageSource: "task" });
  context.workspace = sandbox.workspace;

  const knowledgeDocs = await env.service.listForAgent(USER);
  const [runtime, subagentDefs] = await Promise.all([
    env.configService.buildAgentRuntime(USER, "lite"),
    env.configService.buildSubagentDefs(USER, "lite", { knowledgeDocs }),
  ]);

  const userMessage: AppMessage = { id: `u-${c.id}`, role: "user", parts: [{ type: "text", text: c.q }] };
  const { agentStream } = await runAgentLoop({
    context,
    config: runtime.config,
    models: { execution: createModel(runtime.config.model.id), compaction: createModel(COMPACTION) },
    input: { kind: "main", messages: [userMessage], instructions: buildAgentInstructions(MAIN_INSTRUCTIONS) },
    assistantId: `a-${c.id}`,
    toolServices: { knowledgeService: env.service, subagentDefs },
  });
  await agentStream.consumeStream();
  const steps = await agentStream.steps;
  const answer = (await agentStream.text).trim();

  const tasks = findToolCalls(steps, "task").filter(
    (t) => (t.input as { subagent_type?: string }).subagent_type === "knowledge",
  );
  const asks = findToolCalls(steps, "ask_user_question");
  const delegated = tasks.length > 0;
  const asked = asks.length > 0;
  const subagentSummary =
    tasks.map((t) => (t.output as { summary?: string } | undefined)?.summary ?? "").join("\n---\n") || null;

  const citations = [...answer.matchAll(/\]\((kb:\/\/[^)\s]+)\)/g)].map((m) => {
    const target = parseKnowledgeCitationHref(m[1]);
    const doc = target ? (env.docs.get(target.documentId) ?? null) : null;
    return {
      href: m[1],
      valid: doc !== null && doc.status === "ready",
      doc: doc ? (doc.docNumber ?? doc.title) : null,
    };
  });

  const failures: string[] = [];
  const has = (s: string) => answer.includes(s);
  if (asked && !delegated) failures.push("asked the user before consulting the knowledge base");
  if (c.expect === "delegate" && !delegated) failures.push("did not delegate to the knowledge subagent");
  if (c.expect === "delegate" && asked) failures.push("asked a clarifying question the documents did not require");
  if (c.expect === "no-delegate" && delegated) failures.push("delegated a non-knowledge request");
  if (c.expect === "ask-or-both") {
    if (!delegated) failures.push("did not consult the knowledge base");
    const listsAll = (c.mustInclude ?? []).every((alts) => alts.some(has));
    const askJson = asked ? JSON.stringify(asks[0].input) : "";
    const asksWithCandidates = asked && (c.askOptions ?? []).every((o) => askJson.includes(o));
    if (!asksWithCandidates && !listsAll) {
      failures.push(
        asked
          ? `asked, but the options are not the documented candidates (${(c.askOptions ?? []).join(" / ")})`
          : "neither asked for the missing condition nor listed every candidate",
      );
    }
  } else {
    for (const alts of c.mustInclude ?? []) if (!alts.some(has)) failures.push(`missing value: ${alts.join(" / ")}`);
  }
  for (const bad of c.mustNotInclude ?? []) if (has(bad)) failures.push(`contains stale / wrong value: ${bad}`);
  if (c.cite && !asked) {
    if (citations.length === 0) failures.push("no kb:// citation in the answer");
    else if (!citations.some((ct) => ct.valid && ct.doc === c.cite)) failures.push(`no valid citation of ${c.cite}`);
  }
  if (citations.some((ct) => !ct.valid)) failures.push("a citation points at a missing or non-current document");
  if (c.expect === "uncovered") {
    if (!delegated) failures.push("answered without checking the knowledge base");
    if (!NOT_COVERED.some(has) && !NOT_COVERED_PATTERN.test(answer))
      failures.push("did not say the knowledge base does not cover it");
    if (citations.length > 0) failures.push("cited a document for an uncovered question");
  }

  return {
    id: c.id,
    kind: c.kind,
    q: c.q,
    delegated,
    asked,
    askText: asked ? JSON.stringify(asks[0].input) : null,
    delegationPrompt: delegated ? ((tasks[0].input as { prompt?: string }).prompt ?? null) : null,
    subagentSummary,
    answer,
    citations,
    steps: steps.length,
    failures,
    ms: Date.now() - started,
  };
}

async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (next < items.length) {
        const i = next++;
        out[i] = await fn(items[i]);
      }
    }),
  );
  return out;
}

describe.skipIf(!LIVE)("knowledge — live end-to-end eval (real model)", () => {
  it(
    "answers real questions through the knowledge subagent with correct, cited values",
    async () => {
      initToolRegistry();
      // Same dev wiring as the server bootstrap: system skills from the repo, in-memory meta cache.
      skillRegistry.configure({
        storage: createFsSkillStorage({
          systemDir: resolve(__dirname, "../../../../../skills"),
          userBaseDir: mkdtempSync(join(tmpdir(), "kb-eval-skills-")),
        }),
        cache: createInMemorySkillMetaCache(),
      });
      await skillRegistry.init({ kind: "system" });
      const { service, docs } = await seedLibrary();

      const tierCfg = {
        tier: "lite",
        defaultModelSlug: "eval-default",
        defaultModelGatewayId: MODEL,
        defaultModelContextWindow: 400_000,
        compactionModelSlug: "eval-compaction",
        compactionModelGatewayId: COMPACTION,
        compactionModelContextWindow: 1_000_000,
        maxSteps: 40,
        allowedTools: [],
        creditRate: 1,
        overageStrategy: "block",
        overageLimit: 0,
        monthlyCredits: 0,
      };
      const modelService = {
        getTierConfig: async () => tierCfg,
        resolveModel: async () => ({
          slug: "eval-default",
          gatewayModelId: MODEL,
          isUserKey: false,
          contextWindow: 400_000,
          reasoningEffort: "none" as const,
        }),
      } as unknown as ModelService;
      const agentService = { listDetails: async () => [] } as unknown as AgentService;
      const mcp = {
        connectAndGetTools: async () => undefined,
        getServerNames: async () => [],
        disconnect: async () => {},
      } as unknown as McpToolProvider;
      const configService = createAgentConfigService(modelService, agentService, mcp);

      const only = process.env.LIVE_EVAL_ONLY?.split(",").map((s) => s.trim());
      const cases = only ? CASES.filter((c) => only.includes(c.id)) : CASES;
      const concurrency = Number(process.env.LIVE_EVAL_CONCURRENCY) || 3;

      const results = await mapLimit(cases, concurrency, async (c) => {
        try {
          return await runCase(c, { service, docs, configService });
        } catch (error) {
          return {
            id: c.id,
            kind: c.kind,
            q: c.q,
            delegated: false,
            asked: false,
            askText: null,
            delegationPrompt: null,
            subagentSummary: null,
            answer: "",
            citations: [],
            steps: 0,
            failures: [`run error: ${error instanceof Error ? error.message : String(error)}`],
            ms: 0,
          } satisfies CaseResult;
        }
      });

      const passed = results.filter((r) => r.failures.length === 0).length;
      const lines = results.map(
        (r) =>
          `${r.failures.length ? "✗" : "✓"} ${r.id.padEnd(3)} [${r.kind}] ${r.q}  (delegated=${r.delegated} asked=${r.asked} cites=${r.citations.length} steps=${r.steps} ${(r.ms / 1000).toFixed(0)}s)` +
          (r.failures.length ? `\n      → ${r.failures.join("\n      → ")}` : ""),
      );
      console.log(`\n[knowledge live eval · ${MODEL}] ${passed}/${results.length} passed\n${lines.join("\n")}`);

      const out = process.env.LIVE_EVAL_OUT ?? join(tmpdir(), `knowledge-live-eval-${Date.now()}.json`);
      writeFileSync(out, JSON.stringify({ model: MODEL, passed, total: results.length, results }, null, 2));
      console.log(`[knowledge live eval] full report → ${out}`);

      expect(results.length).toBeGreaterThan(0);
    },
    60 * 60_000,
  );
});
