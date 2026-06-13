---
title: Token 估算
description:
  Token 估算是 compaction 触发和 budget 计算的基石——估错就会在 hard limit
  处崩溃。Anthropic 没公开 Claude tokenizer，项目用 GPT-4o 的 o200k_base
  当代理；本篇展开偏差从哪来、framing 怎么补、当前误差包络多大、callers
  该在哪一层吸收残差。
lang: zh-cn
order: 5
---

## 估错就在 hard limit 处崩溃

`compaction/budget.ts` 用 `W - W_system - W_tools - OUTPUT_RESERVED` 算 W_eff，
所有的压缩触发都从这里派生。如果 estimateTokens 系统性低估，trigger
就被推到一个**实际撑不下**的位置，下一步 LLM 调用直接撞 Anthropic 硬限制
返回 API error。这不是抽象的工程洁癖问题，是会让长跑 agent loop 在
具体某一步崩掉的可观测故障。

精确算 Claude token 的唯一方式是 Anthropic 自己的 `count_tokens` API。
但每一步 prepareStep 加 100-300ms 网络往返，外加额外的 API 依赖，
对热路径不可接受。所以项目走的是**估算 + 回归测试**：用 GPT-4o 的
`o200k_base` 当 Claude 的代理 tokenizer，per-block 分发覆盖 framing，
最后用 Anthropic count_tokens 作为 ground truth 度量误差包络。

## 三种偏差源

把 `estimateTokens(data)` 跟 Anthropic count_tokens 对比，误差来自三个
**性质完全不同**的桶——分清楚才知道往哪打。

**Bucket A · 跨 tokenizer 基线偏差（−12% ~ −28%）**

`o200k_base` 是 OpenAI 给 GPT-4o 训的 BPE，Claude 走自己未公开的
tokenizer。已知规律：

| 内容类型 | 偏差 | 原因 |
| --- | --- | --- |
| 英文 prose | −12% | 两个 BPE 对英文都比较紧凑，差异最小 |
| 代码 / JSON（符号密集） | −22% | Claude tokenizer 把标点切得更细 |
| 中文（CJK） | −28% | o200k 对 CJK 已做过优化，但 Claude 切得更细 |

这是**纯文本下限**——同样字符串两个 tokenizer 算出来就是不一样多。
除非换 tokenizer，否则改不动。

**Bucket B · Wire framing（信封）开销**

Anthropic 在 wire layer 给每条 message、每个 content block 加固定
envelope（role marker、type wrapper、boundary 标识）。tokenizer 算不到
这部分——只有把消息真发出去，Anthropic 才报回完整 input_tokens。

实测靠 count_tokens 反推，每种 block 的 framing 见
`packages/backend/src/utils/token-utils.ts` 顶部常量：

```ts
const MESSAGE_FRAMING_TOKENS = 4;      // 每条 message envelope
const TEXT_BLOCK_FRAMING_TOKENS = 5;   // 每个 text/reasoning block
const TOOL_USE_FRAMING_TOKENS = 30;    // 每个 tool_use block
const TOOL_RESULT_FRAMING_TOKENS = 25; // 每个 tool_result block
```

这些常量是经验值，跟模型版本可能漂移，跟模型号无关——所有 Claude
模型共享同一套 tokenizer，所以一组常量打天下。

**Bucket C · Tools-mode 额外开销**

这是最大的一项。当请求里 `tools[]` 非空时，Anthropic 会在 system 段
注入一段固定的 "tool-use preamble"（告诉模型 tool calling 的协议），
而且每个 tool 的 schema 用**比 raw JSON 远更冗长的格式**编码（含 type
/ properties / required / description 多重 wrapper）。实测每个 tool 实际
占位是 `JSON.stringify(input_schema)` 的 ~2 倍。

`packages/backend/src/agent/agent-loop.ts` 里三个常量负责吸收这部分：

```ts
const TOOLS_MODE_BASE_OVERHEAD = 200;     // tools[] 非空时一次性 preamble
const TOOL_WIRE_FRAMING_TOKENS = 50;      // 每个 tool 信封
const TOOL_SCHEMA_WIRE_MULTIPLIER = 2.0;  // jsonSchema 实际占位倍数
```

只在请求至少有一个 tool 时才加 `TOOLS_MODE_BASE_OVERHEAD`——空 tools
不触发 preamble。

## 函数的分发结构

`estimateTokens(data)` 是 polymorphic dispatcher，按输入形态分发到不同
代价的路径。**顺序是有讲究的**：

1. **数组** → 递归相加（过滤 null / undefined）
2. **string** → tokenizeText（无 framing；caller 自己决定是不是 system / 文本片段）
3. **message-shaped**（含 `role` 字段）→ estimateMessageTokens：加 `MESSAGE_FRAMING_TOKENS`，再递归 content / parts
4. **part-shaped**（含 `type` 字段）→ estimateBlockTokens：按 type 分发到 text / tool-call / tool-result / image / 自定义
5. **ad-hoc object** → stripBinary + stringify + tokenize（兼容 `{ input, output }` 工具 IO 包）

每条路径加 framing 的位置不同——这是 per-block 分发的核心价值：tool-call
block 不会被错算成一坨大括号文本，image part 也不会按 base64 字节
tokenize（用 `IMAGE_TOKEN_ESTIMATE = 2000` 固定开销代替）。

## 当前误差包络

跟 Anthropic count_tokens（claude-haiku-4-5）的 fair 对比，见
`utils/__tests__/token-utils.real-data.test.ts`。两次跑确定性一致：

| 样本 | estimate | actual | err |
| --- | ---: | ---: | ---: |
| 英文 prose | 134 | 152 | **−11.8%** |
| 中文 prose（CJK） | 161 | 222 | **−27.5%** |
| TypeScript 代码 | 132 | 169 | **−21.9%** |
| JSON 配置 | 144 | 187 | **−23.0%** |
| 真实 agent turn（text + tool-call + tool-result） | 548 | 831 | **−34.1%** |
| 全量请求（system + tools + 1 message） | 1333 | 1395 | **−4.4%** |
| **TOTAL** | **2452** | **2956** | **−17.1%** |
| MAE | | | **20.5%** |

**两个关键观察**：

第一，**全是低估**，没有一条高估。这是结构性的——tokenizer 偏低 +
framing 缺失 + tools-mode overhead 漏算，三个 bucket 全部往低估方向叠加。

第二，**Full request 已 −4.4%**——这是生产 budget 计算的实际形态
（system + tools + messages 三块求和）。`Real agent turn` 的 −34% 是
mid-loop ReAct 累积态，但生产里它的影响有限（下一节说明）。

## Caller 侧吸收残差

`compaction/input-tokens.ts` 在 step ≥ 2 走的是
`prevStepTotalTokens + countNextStepInputTokens(rawMsgs)`——前者是
**Anthropic 上一步 streaming response 报回的真实值**，后者只算 pending
增量。估算误差在 step ≥ 2 上自动收敛到 Anthropic 实测。

只有两个地方真正依赖纯估算：

1. **S_1 边界**（第一步）：`prevStepTotalTokens === null` 时全量
   `estimateTokens(rawMsgs)`。但 step 1 的 rawMsgs 通常只有初始 user
   消息，体积小，−30% 也只是几十 token 误差。
2. **`computeBudget`**：`systemTokens` / `toolsTokens` 在
   `agentLoop` 起手实测后注入 deps。这两个用 Full request 形态
   度量，误差已 −4.4%。

所以 mid-loop tool-heavy 的 −34% 在生产 budget 中**结构性地不出现**。

## Regression baseline 怎么用

```bash
AI_GATEWAY_API_KEY=...  pnpm --filter @zapvol/backend test:real-tokens
```

这条命令跑 `token-utils.real-data.test.ts`，对 6 个真实样本跟 Anthropic
count_tokens（走 Vercel AI Gateway 端到端代理，免费不计费）对比，打印
一张误差表，并断言：

- 单点 abs err < 40%
- 聚合 abs err < 22%

CI **不应跑**这个测试——需要外部 API key、有 ~10s latency、且依赖
Anthropic 模型行为稳定。本地改 framing 常量后 ad-hoc 跑一次即可。
无 key 时 `describe.skipIf` 整段自动跳过，不会 break 普通测试套件。

## 什么情况下要调常量

调常量等于在**修一个 production 故障**——不是优化游戏。判断标准是
观察到的具体信号，不是"觉得不够准"：

| 信号 | 调哪里 |
| --- | --- |
| 长跑 agent 撞 Anthropic context-window hard limit | 加 `wEff *= 0.85` safety margin（在 `compaction/budget.ts`） |
| Cache hit ratio dashboard 算出的成本明显偏低 | 同上（监控失真是估算偏低的副作用） |
| 新增 / 改 tool schema 后 budget 误差变大 | 重跑 `test:real-tokens`，看 tool 相关常量是否需要再调 |
| 模型升级（Claude 5 / Opus 5 等） | 跑 `test:real-tokens`，看是不是整体偏移，决定是否换 tokenizer |

**不要**根据"感觉"调常量——所有改动必须配 `test:real-tokens` 跑出的
具体数字。每个常量改动都意味着 production 里的 compaction trigger 时机
会移位，没有数字支持就是赌博。

## 跟其它章节的关系

- [上下文压缩](compaction.md) 是 token 估算的直接消费者：trigger /
  stop 阈值用估算输出算出来。
- [Prompt Caching](prompt-caching.md) 反向受影响：cache hit ratio 报告
  从 streaming response 拿 actual tokens，估算误差只影响计划侧（决定
  何时下 breakpoint），不影响计费侧。
- [上下文管理总览](context-management.md) 把这些都串起来。
