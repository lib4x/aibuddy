/**
 * estimateTokens 真实数据误差测量。
 *
 * Ground truth: Anthropic `messages.count_tokens` API(免费、不计费)。
 * 度量目标: token-utils.ts 用 GPT-4o 的 o200k_base tokenizer 估算 Claude token,
 *           跨模型 tokenizer 的系统性偏差到底有多大。
 *
 * 样本是真实风格内容,不是 `"A".repeat(N)`:
 *   - 英文 prose / 中文 prose(CJK 跨 tokenizer 偏差最大)
 *   - 真实 TypeScript 代码 / JSON 配置
 *   - 真实 ModelMessage 形态(text + tool-call + tool-result)
 *   - 全量 agent 请求(system + tools + messages 三块求和) ← agent-loop.ts 实际形态
 *
 * Auth: 优先 ANTHROPIC_API_KEY 直连;否则用 AI_GATEWAY_API_KEY 走 Vercel AI Gateway
 * (`https://ai-gateway.vercel.sh`),Gateway 端到端代理 count_tokens 到 Anthropic 原生
 * 端点,免费不计费。两个都没设则整个 describe 自动 skip。
 *
 * 跑法(默认 reporter 也能看到 console.log 的误差表):
 *   AI_GATEWAY_API_KEY=...        pnpm --filter @zapvol/backend test:real-tokens
 *   ANTHROPIC_API_KEY=sk-ant-...  pnpm --filter @zapvol/backend test:real-tokens
 *
 * 等价手敲(不加 script):
 *   AI_GATEWAY_API_KEY=...  pnpm --filter @zapvol/backend test src/utils/__tests__/token-utils.real-data.test.ts -- --reporter=verbose
 */

import { describe, expect, it } from "vitest";

import { estimateTokens, type TokenEstimateInput } from "../token-utils";

const ANTHROPIC_API_KEY = process.env.ANTHROPIC_API_KEY;
const AI_GATEWAY_API_KEY = process.env.AI_GATEWAY_API_KEY;
const COUNT_TOKENS_API_KEY = ANTHROPIC_API_KEY ?? AI_GATEWAY_API_KEY;
const COUNT_TOKENS_BASE_URL = ANTHROPIC_API_KEY ? "https://api.anthropic.com" : "https://ai-gateway.vercel.sh";

const ANTHROPIC_MODEL = "claude-haiku-4-5";

// 单点 / 聚合误差阈值。跨 tokenizer + per-block 启发式不可能 0 误差,
// 设宽松上限保护回归。当前基线(2026-06):
//   - 纯文本: -12% ~ -28% (o200k_base 跟 Claude tokenizer 的天然偏差,CJK 最大)
//   - tool-heavy(mid-loop ReAct): -34%(消息含 tool_use/tool_result 时残差)
//   - 全量 agent 请求(system + tools + msg): -4% (生产 budget 计算形态,误差小)
//   - 聚合: -17% (跨样本求和)
const PER_SAMPLE_ABS_ERROR_LIMIT = 0.4; // ±40%(包住 Real agent turn 的 -34% + 噪声)
const AGGREGATE_ABS_ERROR_LIMIT = 0.22; // ±22%(当前 17% + 噪声)

// ============================================================================
// Anthropic 协议 shape
// ============================================================================

type AnthropicTextBlock = { type: "text"; text: string };
type AnthropicToolUseBlock = {
  type: "tool_use";
  id: string;
  name: string;
  input: Record<string, unknown>;
};
type AnthropicToolResultBlock = {
  type: "tool_result";
  tool_use_id: string;
  content: string | Array<AnthropicTextBlock>;
};
type AnthropicMessage = {
  role: "user" | "assistant";
  content: string | Array<AnthropicTextBlock | AnthropicToolUseBlock | AnthropicToolResultBlock>;
};
type AnthropicTool = {
  name: string;
  description: string;
  input_schema: { type: "object"; properties: Record<string, unknown>; required?: string[] };
};

interface CountTokensRequest {
  system?: string;
  messages: AnthropicMessage[];
  tools?: AnthropicTool[];
}

async function anthropicCountTokens(req: CountTokensRequest): Promise<number> {
  const res = await fetch(`${COUNT_TOKENS_BASE_URL}/v1/messages/count_tokens`, {
    method: "POST",
    headers: {
      "x-api-key": COUNT_TOKENS_API_KEY!,
      "anthropic-version": "2023-06-01",
      "content-type": "application/json",
    },
    body: JSON.stringify({ model: ANTHROPIC_MODEL, ...req }),
  });
  if (!res.ok) {
    const body = await res.text();
    throw new Error(`count_tokens HTTP ${res.status}: ${body}`);
  }
  const json = (await res.json()) as { input_tokens: number };
  return json.input_tokens;
}

// ============================================================================
// 真实内容样本
// ============================================================================

const ENGLISH_PROSE = `\
Prompt caching changes how you should think about the economics of long-running agents.
The headline number people quote is "10× cheaper on cache hits", but that hides the real
geometry: cache writes cost 1.25× the base input rate, cache reads cost 0.10×. So if your
cache only survives one turn before being invalidated, you're paying more than baseline.
The break-even point depends on your hit rate and the share of your prompt that's actually
stable across turns. A constitution-style system prompt with a small dynamic suffix is the
sweet spot; an interleaved "current state" injection at every turn is the worst case.`;

const CHINESE_PROSE = `\
上下文压缩跟 prompt cache 是同一根坐标轴上的两个杠杆,不是替代关系。
Cache 是"把同样的内容算便宜",压缩是"把同样的预算装更多内容"。算净值的时候,
得把 cache write (1.25×) 跟 read (0.10×) 双侧都拆开看——只盯着 read 那 10% 价格,
会让你以为 cache 一定划算,但写入那一刻已经多付了 25%。如果命中率不够覆盖这个溢价,
缓存就是负收益。压缩则相反:它降低的是每轮 prompt 体积,但代价是失去保真度。`;

const TYPESCRIPT_CODE = `\
export function createTaskService(repo: TaskRepository, log: Logger): TaskService {
  async function listTasks(userId: string, opts?: ListTasksOptions): Promise<Task[]> {
    const rows = await repo.findByUser(userId, opts);
    log.debug({ userId, count: rows.length }, "tasks.list");
    return rows.map(toTask);
  }
  async function createTask(input: NewTaskInput): Promise<Task> {
    const validated = newTaskSchema.parse(input);
    const row = await repo.insert(toNewTask(validated));
    return toTask(row);
  }
  return { listTasks, createTask };
}`;

const JSON_CONFIG = JSON.stringify(
  {
    name: "@zapvol/backend",
    version: "0.0.1",
    main: "./dist/index.js",
    exports: {
      ".": { types: "./src/index.ts", require: "./dist/index.js", default: "./src/index.ts" },
    },
    dependencies: {
      "@ai-sdk/anthropic": "^3.0.62",
      "@ai-sdk/openai": "^3.0.46",
      ai: "^6.0.134",
      "js-tiktoken": "^1.0.21",
      zod: "^4.3.6",
    },
  },
  null,
  2,
);

// ============================================================================
// 真实 ModelMessage 形态(一轮典型 agent turn)
// ============================================================================

const REAL_TURN_INPUT: TokenEstimateInput = [
  {
    role: "user",
    content: "What does the createTaskService factory in packages/backend/src/services/task-service.ts return?",
  },
  {
    role: "assistant",
    content: [
      { type: "text", text: "Let me read the file to check the factory's return shape." },
      {
        type: "tool-call",
        toolCallId: "toolu_01abc",
        toolName: "read_file",
        input: { path: "packages/backend/src/services/task-service.ts", offset: 0, limit: 50 },
      },
    ],
  },
  {
    role: "tool",
    content: [
      {
        type: "tool-result",
        toolCallId: "toolu_01abc",
        toolName: "read_file",
        output: {
          type: "text",
          value:
            "export function createTaskService(repo: TaskRepository, log: Logger): TaskService {\n" +
            "  async function listTasks(userId: string): Promise<Task[]> { ... }\n" +
            "  async function createTask(input: NewTaskInput): Promise<Task> { ... }\n" +
            "  return { listTasks, createTask };\n}",
        },
      },
    ],
  },
  {
    role: "assistant",
    content: [
      {
        type: "text",
        text:
          "createTaskService returns a TaskService object exposing two methods: " +
          "listTasks(userId) returning Promise<Task[]>, and createTask(input) returning Promise<Task>.",
      },
    ],
  },
];

const REAL_TURN_ANTHROPIC: AnthropicMessage[] = [
  {
    role: "user",
    content: "What does the createTaskService factory in packages/backend/src/services/task-service.ts return?",
  },
  {
    role: "assistant",
    content: [
      { type: "text", text: "Let me read the file to check the factory's return shape." },
      {
        type: "tool_use",
        id: "toolu_01abc",
        name: "read_file",
        input: { path: "packages/backend/src/services/task-service.ts", offset: 0, limit: 50 },
      },
    ],
  },
  {
    role: "user",
    content: [
      {
        type: "tool_result",
        tool_use_id: "toolu_01abc",
        content:
          "export function createTaskService(repo: TaskRepository, log: Logger): TaskService {\n" +
          "  async function listTasks(userId: string): Promise<Task[]> { ... }\n" +
          "  async function createTask(input: NewTaskInput): Promise<Task> { ... }\n" +
          "  return { listTasks, createTask };\n}",
      },
    ],
  },
  {
    role: "assistant",
    content: [
      {
        type: "text",
        text:
          "createTaskService returns a TaskService object exposing two methods: " +
          "listTasks(userId) returning Promise<Task[]>, and createTask(input) returning Promise<Task>.",
      },
    ],
  },
];

const REAL_TURN_TOOLS: AnthropicTool[] = [
  {
    name: "read_file",
    description: "Read a file from the filesystem.",
    input_schema: {
      type: "object",
      properties: {
        path: { type: "string" },
        offset: { type: "number" },
        limit: { type: "number" },
      },
      required: ["path"],
    },
  },
];

// ============================================================================
// 真实"全量 agent 请求"样本: system + tools + messages
// 模拟 agent-loop.ts 一步 LLM 调用的完整形态。estimateTokens 在生产里也是
// 分别算三块再求和(systemTokens / toolsTokens / messages tokens)。
// ============================================================================

const REAL_SYSTEM_PROMPT = `You are Zapvol, an AI agent that helps users accomplish work in their browser, filesystem, and codebase.

# Core principles
- Be concise. Long preambles waste tokens and the user's time.
- Use tools when they advance the task; don't narrate what a tool would do, just call it.
- Prefer reading code over guessing. When the user references "the X service" or "the Y page", find it first.
- When you finish a task, deliver the result via the \`complete\` tool — don't end on a chat message that says "I'll do X next" without doing X.

# Tool usage discipline
- One tool per step. The harness wraps your call in a retry / timeout / audit layer; making two concurrent calls breaks that.
- Tools have per-call deadlines. If a tool fails with a deadline error, the operation may have partially completed — check state before retrying.
- File-mutation tools (\`write\`, \`edit\`) require you to have just \`read\` the file. The system tracks "freshness" and will reject mutations to stale views.

# Conversation hygiene
- Don't apologize, don't preface ("Sure, here's…"), don't sign off.
- When uncertain, ask a single clarifying question with 2-4 concrete options rather than producing a hedged answer.
- Treat hidden state ("user is on Windows", "project uses pnpm not npm") as facts you must surface in your reasoning, not as defaults.`;

const REAL_FULL_REQUEST_MESSAGES_INPUT: TokenEstimateInput = [
  {
    role: "user",
    content:
      "I'm seeing intermittent failures in the task-service tests on CI. The failures look like " +
      "race conditions when two tests both call createTask. Can you find the test file and check whether " +
      "it's using a shared DB connection without isolation?",
  },
];

const REAL_FULL_REQUEST_MESSAGES_ANTHROPIC: AnthropicMessage[] = [
  {
    role: "user",
    content:
      "I'm seeing intermittent failures in the task-service tests on CI. The failures look like " +
      "race conditions when two tests both call createTask. Can you find the test file and check whether " +
      "it's using a shared DB connection without isolation?",
  },
];

const REAL_FULL_REQUEST_TOOLS: AnthropicTool[] = [
  {
    name: "read_file",
    description:
      "Read a file from the filesystem. Returns the file's content as a string. Use this before " +
      "editing a file or when the user references a file by path or name.",
    input_schema: {
      type: "object",
      properties: {
        path: { type: "string", description: "Absolute or workspace-relative file path." },
        offset: { type: "number", description: "Line number to start reading from (0-indexed)." },
        limit: { type: "number", description: "Maximum number of lines to read." },
      },
      required: ["path"],
    },
  },
  {
    name: "grep",
    description:
      "Search for a regex pattern across files. Returns matching lines with file path and line number. " +
      "Prefer this over listing all files and reading each one.",
    input_schema: {
      type: "object",
      properties: {
        pattern: { type: "string", description: "Regex pattern (ripgrep syntax)." },
        path: { type: "string", description: "Directory or file to search in." },
        glob: { type: "string", description: "Glob filter, e.g. '*.ts'." },
        type: { type: "string", description: "Predefined file type, e.g. 'ts', 'py'." },
      },
      required: ["pattern"],
    },
  },
  {
    name: "bash",
    description:
      "Execute a shell command. Output is captured and returned. Avoid commands that require interactive input. " +
      "Long-running commands should use run_in_background.",
    input_schema: {
      type: "object",
      properties: {
        command: { type: "string" },
        timeout: { type: "number", description: "Timeout in milliseconds. Default 120000, max 600000." },
        run_in_background: { type: "boolean" },
      },
      required: ["command"],
    },
  },
  {
    name: "complete",
    description: "Signal that the task is complete. Provide a final summary for the user.",
    input_schema: {
      type: "object",
      properties: {
        summary: { type: "string", description: "1-3 sentence summary of what was accomplished." },
      },
      required: ["summary"],
    },
  },
];

/**
 * 估算 tools 数组的 token 数,mirror agent-loop.ts 的 `estimateToolsTokens`:
 *   tools 非空: + TOOLS_MODE_BASE_OVERHEAD(一次性 preamble)
 *   per-tool: name + description + JSON.stringify(input_schema) × wire-multiplier + framing
 *
 * 常量必须跟 agent-loop.ts 保持一致(那边改了这里也得改)。
 */
function estimateToolsTokensLocal(tools: AnthropicTool[]): number {
  if (tools.length === 0) return 0;
  const TOOLS_MODE_BASE_OVERHEAD = 200;
  const TOOL_WIRE_FRAMING_TOKENS = 50;
  const TOOL_SCHEMA_WIRE_MULTIPLIER = 2.0;
  let total = TOOLS_MODE_BASE_OVERHEAD;
  for (const tool of tools) {
    total += estimateTokens(tool.name) + TOOL_WIRE_FRAMING_TOKENS;
    total += estimateTokens(tool.description);
    total += Math.ceil(estimateTokens(JSON.stringify(tool.input_schema)) * TOOL_SCHEMA_WIRE_MULTIPLIER);
  }
  return total;
}

// ============================================================================
// 样本注册
// ============================================================================

interface Sample {
  name: string;
  /** 调用 estimateTokens 算出的本地估算 token 总数 */
  estimate: () => number;
  /** 等价的 count_tokens 请求 */
  anthropic: CountTokensRequest;
}

const samples: Sample[] = [
  {
    name: "English prose",
    estimate: () => estimateTokens(ENGLISH_PROSE),
    anthropic: { messages: [{ role: "user", content: ENGLISH_PROSE }] },
  },
  {
    name: "Chinese prose (CJK)",
    estimate: () => estimateTokens(CHINESE_PROSE),
    anthropic: { messages: [{ role: "user", content: CHINESE_PROSE }] },
  },
  {
    name: "TypeScript code",
    estimate: () => estimateTokens(TYPESCRIPT_CODE),
    anthropic: { messages: [{ role: "user", content: TYPESCRIPT_CODE }] },
  },
  {
    name: "JSON config",
    estimate: () => estimateTokens(JSON_CONFIG),
    anthropic: { messages: [{ role: "user", content: JSON_CONFIG }] },
  },
  {
    name: "Real agent turn (text + tool-call + result)",
    // 必须把 tools schema 加进估算,因为 anthropic 一侧也带 tools。agent-loop 里
    // toolsTokens 是单独算的,这里 mirror 同样的求和方式。
    estimate: () => estimateToolsTokensLocal(REAL_TURN_TOOLS) + estimateTokens(REAL_TURN_INPUT),
    anthropic: { messages: REAL_TURN_ANTHROPIC, tools: REAL_TURN_TOOLS },
  },
  {
    name: "Full request (system + tools + messages)",
    estimate: () =>
      estimateTokens(REAL_SYSTEM_PROMPT) +
      estimateToolsTokensLocal(REAL_FULL_REQUEST_TOOLS) +
      estimateTokens(REAL_FULL_REQUEST_MESSAGES_INPUT),
    anthropic: {
      system: REAL_SYSTEM_PROMPT,
      tools: REAL_FULL_REQUEST_TOOLS,
      messages: REAL_FULL_REQUEST_MESSAGES_ANTHROPIC,
    },
  },
];

// ============================================================================
// 测试
// ============================================================================

interface PerSampleResult {
  name: string;
  estimated: number;
  actual: number;
  signedErrPct: number;
}

// 命中下面这个 describe 需要 ANTHROPIC_API_KEY 或 AI_GATEWAY_API_KEY;CI 不应跑(成本+稳定性)。
// 本地 ad-hoc 跑用。
describe.skipIf(!COUNT_TOKENS_API_KEY)("estimateTokens — 真实数据 vs Anthropic ground truth", () => {
  // 单点测试:每条样本一个 it,失败定位清晰。
  for (const sample of samples) {
    it(`${sample.name} — 单点 abs err < ${(PER_SAMPLE_ABS_ERROR_LIMIT * 100).toFixed(0)}%`, async () => {
      const estimated = sample.estimate();
      const actual = await anthropicCountTokens(sample.anthropic);
      const signedErr = (estimated - actual) / actual;
      // eslint-disable-next-line no-console
      console.log(
        `  [${sample.name}] estimated=${estimated} actual=${actual} ` +
          `err=${formatSignedPct(signedErr)} (abs=${(Math.abs(signedErr) * 100).toFixed(1)}%)`,
      );
      expect(Math.abs(signedErr)).toBeLessThan(PER_SAMPLE_ABS_ERROR_LIMIT);
    }, 20_000);
  }

  // 聚合误差 + 汇总表(跑一次 fetch 给所有样本,顺便打误差表给用户看)
  it(`聚合 abs err < ${(AGGREGATE_ABS_ERROR_LIMIT * 100).toFixed(0)}% 并打印误差表`, async () => {
    const results: PerSampleResult[] = [];
    let totalEstimated = 0;
    let totalActual = 0;

    for (const sample of samples) {
      const estimated = sample.estimate();
      const actual = await anthropicCountTokens(sample.anthropic);
      totalEstimated += estimated;
      totalActual += actual;
      results.push({ name: sample.name, estimated, actual, signedErrPct: ((estimated - actual) / actual) * 100 });
    }

    const aggregateSignedErr = (totalEstimated - totalActual) / totalActual;
    const mae = results.reduce((s, r) => s + Math.abs(r.signedErrPct), 0) / results.length;

    // eslint-disable-next-line no-console
    console.log(renderTable(results, totalEstimated, totalActual, aggregateSignedErr, mae));

    expect(Math.abs(aggregateSignedErr)).toBeLessThan(AGGREGATE_ABS_ERROR_LIMIT);
  }, 60_000);
});

// ============================================================================
// 输出格式化
// ============================================================================

function formatSignedPct(frac: number): string {
  const pct = frac * 100;
  const sign = pct >= 0 ? "+" : "";
  return `${sign}${pct.toFixed(1)}%`;
}

function renderTable(
  results: PerSampleResult[],
  totalEstimated: number,
  totalActual: number,
  aggregateSignedErr: number,
  mae: number,
): string {
  const nameWidth = Math.max(...results.map((r) => r.name.length), "Sample".length);
  const pad = (s: string, n: number) => s.padEnd(n);
  const padR = (s: string, n: number) => s.padStart(n);

  const header = `  ${pad("Sample", nameWidth)}  ${padR("estimate", 10)}  ${padR("actual", 8)}  ${padR("err", 8)}`;
  const sep = `  ${"-".repeat(nameWidth)}  ${"-".repeat(10)}  ${"-".repeat(8)}  ${"-".repeat(8)}`;
  const rows = results
    .map(
      (r) =>
        `  ${pad(r.name, nameWidth)}  ${padR(String(r.estimated), 10)}  ${padR(String(r.actual), 8)}  ` +
        padR(formatSignedPct(r.signedErrPct / 100), 8),
    )
    .join("\n");
  const totalRow =
    `  ${pad("TOTAL", nameWidth)}  ${padR(String(totalEstimated), 10)}  ${padR(String(totalActual), 8)}  ` +
    padR(formatSignedPct(aggregateSignedErr), 8);

  return [
    "",
    `  ===== estimateTokens vs Anthropic ground truth (${ANTHROPIC_MODEL}) =====`,
    `  via ${COUNT_TOKENS_BASE_URL}`,
    "",
    header,
    sep,
    rows,
    sep,
    totalRow,
    "",
    `  Aggregate signed error: ${formatSignedPct(aggregateSignedErr)}  (求和后正负抵消视角)`,
    `  Mean absolute error  : ${mae.toFixed(1)}%       (单点平均偏差幅度)`,
    "",
  ].join("\n");
}
