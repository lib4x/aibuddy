# Compaction2:对齐 Claude Code 的压缩逻辑

> 状态:**实现中**。目标不是替换现有 `compaction/`(decision-log),而是**忠实移植 Claude Code 的压缩逻辑**,产物适配我们系统的消息类型(`ZapvolUIMessage` / `meta` boundary)。参考:`apps/marketing/src/content/docs/en/claude-code/compaction.md`(项目对 CC 的逆向)。

## 为什么另起一套

decision-log(`compaction/`)是"每轮后台抽取 typed entry、激进丢历史"的赌注;CC 是被海量长会话验证过的"**廉价优先分层 + 阈值触发单次结构化摘要**"。先把 CC 这套照搬过来、在我们消息结构上跑通,再谈取舍。详见 `compaction-log.md` §0 的控制流修正与本次讨论。

## 三个数(CC `autoCompact.ts` 原样)

| 数 | 含义 | 算法 |
| --- | --- | --- |
| 模型上下文窗口 | 硬上限 | `contextWindow` |
| 有效窗口 | 留出摘要输出余量后的可用窗口 | `contextWindow - min(maxOutput, 20_000)` |
| auto-compact 阈值 | 触发点 | `effectiveWindow - 13_000` |

20k 是 CC 从 telemetry 标定的(摘要输出 p99.99 ≈ 17,387);13k 是 `AUTOCOMPACT_BUFFER_TOKENS`。

## 分层(CC 五层,本移植取核心三层)

| Tier | 成本 | 做什么 | 本仓状态 |
| --- | --- | --- | --- |
| 1. Microcompact | 零 LLM | 清陈旧的可压工具结果(`COMPACTABLE_TOOLS`),换占位符 | **本次实现** |
| 2. Session memory | 零 LLM | 丢已被长期记忆吸收的旧轮 | 暂缓(我们暂无 session memory) |
| 3. Auto-compact | 1 次 LLM | 阈值触发,产出结构化摘要,替换 boundary 之前的历史 | **下一步** |
| 4. Reactive(413 兜底) | 1 次 LLM | API 413 → 压一次重试 | 暂缓 |
| 5. Context collapse | 增量 | 独立系统,90%/95% 触发 | 不做 |

核心原则:**廉价先行,贵的(LLM)只在便宜层兜不住时才触发**。

## 贴合我们系统的适配点

1. **Boundary = `meta` 消息**:`{ role: "meta", metadata: { subtype: "compact_boundary", ... } }`。`asUIMessages` 已自动把 meta 滤出 LLM 入参,等价 CC 的"boundary 不进 prompt"。CC 还有 `microcompact_boundary` 变体 —— 现有 `compactBoundaryMetadataSchema` 的 `triggeredBy` 枚举是 V2 形态,接入时再扩(本次 microcompact 先不落 boundary 消息,只返回统计,避免改 common)。
2. **`COMPACTABLE_TOOLS` 映射**:见 `config.ts`。判据照 CC —— 可重得 / 幂等 / 输出臃肿、且清掉不丢任务状态;有状态工具排除。
3. **Token 计数注入**:`Compaction2Deps.countTokens`,不硬依赖旧 `compaction/utils`,保持独立。
4. **摘要 prompt**:复用 `prompts/compaction-instructions.ts`(V2 的 4 段,或 CC 9 段裁剪版)—— Tier 3 落地时定。
5. **摘要再注入**:CC 把摘要包成 user 消息("This session is being continued…"+ transcript 回指)。我们用 `view_turn` 等价回指。

## 不做 / 暂缓

- 不接入 agent loop(`buildLoopInput` / `runner` 不动);compaction2 是纯函数库,先独立成型 + 单测。
- 不动 `common` 的 `compactBoundaryMetadataSchema`(留待接入阶段)。
- Tier 2 / 4 / 5 暂缓。

## 文件

各压缩策略按版本放在 `compaction/` umbrella 下的子目录(将来 lab 可并排验证多个引擎)。

```
agent/compaction/
  …(V1 decision-log:turn/ · tool/ · build-loop-input.ts · runner.ts …)
  v2/                          ← CC 对齐引擎(纯函数库)
    config.ts        三个数 + 阈值 + COMPACTABLE_TOOLS + 占位符 + 熔断常量
    types.ts         Compaction2Deps + 各 tier 结果类型
    micro-compact.ts Tier 1:清陈旧可压工具结果(零 LLM)
    summarize.ts / summary-prompt.ts / auto-compact.ts   Tier 3:阈值摘要
    boundaries.ts    压缩边界(meta 消息)+ 只压最近一个边界之后
    compact.ts       compactHistory / shouldCompactHistory(闭环单一入口)
    index.ts         公开 API
    __tests__/
  v2-engine.ts                 ← 桥接层:Compaction2Deps 适配器 + flag + runTurnCompaction2
  __tests__/v2-engine.test.ts
```
