# 统一 checkpoint 压缩(PartMessage + 快照/重放)

> **命名**:摘要的最小单元是「part」(区别于早先按 turn 折叠的做法)。历史上曾有 `turn`(rolling)/`segmented` 两代
> 引擎并存,均已移除;本文档描述的 part 引擎现为**唯一**压缩引擎。

> **状态:唯一压缩引擎,全量接线。** `createCompactionEngine` 直接构造它(不再有引擎选择器)。兜底摘要器
> (`createSummarizer`)复用摘要宪法(`ROLLING_SYSTEM_PROMPT`),带「主模型 → 兜底模型 → 静态兜底」三级降级和共享
> 的 Σ-cap,保证每轮都重发的摘要头在长任务里不会无限膨胀。持久化的 `SnapshotRepository` 在 server(PG
> `task_compaction_snapshot`)和 desktop(SQLite)两个 composition root 都已接好,跨轮的还原与迭代摘要链得以留存。
> 隔离路径(subagent / chat / benchmark / 测试)不注入 repo,退化为纯内存,每轮从裸历史重推。

## 一个核心不变式:preflight 恢复 checkpoint,step 增量 reduce

本引擎里**没有"turn 引擎"也没有"step 引擎"之分**。职责这样分:

- **`runPreflight`(turn 起手,不在热路径)**:**恢复有界 checkpoint** —— 在裸全量历史上 `replay`(套回持久
  summary + 各 part 削减态),把进入 step 的 M0 收敛成「summary + 近窗」;并种入跨轮真实锚。**不 reduce/floor**。
- **`compactStep`(loop 内每一步,含 step0)**:走 `compact` —— 在有界 M0(+ 新增长)上 replay + 门槛 + reduce + floor。
  turn 起手若仍超预算,由 step0 增量 reduce。

```
runPreflight(uiMessages, ctx):  project(replay(reconstruct(ui), store)) + seedAnchor  # 恢复有界 checkpoint,不 reduce
compactStep(modelMessages, ctx):    compact(reconstruct(model), ctx)                       # 每一步(含 step0);耗尽时抛错

compact(parts, ctx):                                  # step 的压缩流水线(L6)
    replayed = replay(parts, store)                   # L3:无条件套用已存形态(还原「上次到哪」)
    if not state.shouldCompact(budget.trigger):       # L5:门槛 + 防抖(只读实测锚 + 增量)
        return project(replayed)                      #   仅靠还原就够 → 直接投影
    reduced = reduceToBudget(replayed, ..., predicted) # L4:最老优先削减到预算(predictedTokens 为真实起点,含 floor)
    return project(reduced)                           # L1:PartMessage[] → ModelMessage[]
```

**为什么 replay 在两处、reduce 只在 step(长程有界的关键)**:`replay` 的权威一次在 **preflight**,跑在**裸全量历史**上
—— coverage 边界与完整 `toolCallId` 都在场,`applySummary` 命中、把老 turn 折进 summary。这就是长程下 M0 不随历史无界
增长的机制:若 preflight 不 replay 而把裸全量历史交给 step,则 SDK "每步 raw
态重拼"会让**每一步**都重新解析、重新折叠整段历史 —— O(历史)/步,随轮次无界膨胀。step 的 `compact` 在已折叠的 M0 上
**再** replay 一次:此时 coverage 已折进 summary、不在 parts 里,`applySummary` 靠 `isSummaryAlreadyApplied`(头部已是物化的
Task Context 块)识别为**幂等空操作**(不 warn、不重折);裸尾巴上的新工具照常按 `toolCallId` 套用,reduce 只削这一 turn
的新增长。故 replay 幂等、可安全跑两次;reduce 只在 step(preflight 不 reduce,turn 起手的超预算由 step0 兜)。

| 边界 | 消息源 | 动作 | 原因 |
| --- | --- | --- | --- |
| **preflight**(不在热路径) | UIMessage(裸、全量历史) | **replay 恢复有界 checkpoint**,不 reduce | 裸源上 replay coverage 命中 → 折叠老 turn → M0 有界,长程不膨胀 |
| **step**(热路径,含 step0) | ModelMessage(有界 M0 + 新增量) | **完整 compact**(replay+门槛+reduce+floor) | 有界 M0 上增量压;floor 每步都可用,耗尽则抛 `ContextLengthError` 交 error-recovery |

**热路径的同步 LLM 只剩 FLOOR,且按需。** 早期版本让 `shrink` 在现场跑工具自己的 LLM 压缩,于是"step 该不该 mint"成了
成本权衡。现在 `shrink` 是**廉价 read-through**:它读 `onToolExecutionEnd` 在工具完成时**急切**写入共享
`task_tool_compaction` 的预处理形态,命中即用、miss 回落 `drop`——每步都无脑尝试,不在热路径起
LLM。唯一的同步 LLM 是 summarize **FLOOR**(把最老前缀整段折叠):它按预算才决定折哪段、没法提前预处理。**FLOOR 现在
每步都可用**(不再有 `allowLlmFloor` 闸)——超预算就地折叠,而不是"抛错 → 重跑整轮";`ContextLengthError` 从此只表示
"连 floor 都塞不下"的真·硬限。

- **延迟**:热路径优先靠廉价手段(`shrink` 读缓存 → `drop`);只有它们用尽仍超 trigger 才动 floor LLM,超到连 floor 都
  塞不下才抛 `ContextLengthError` 交 error-recovery。
- **确定性**由一条通用规则保证:凡落库的形态必可确定性还原——tool 预处理落 `task_tool_compaction`(`onToolExecutionEnd`
  写)、floor summary 落快照 store。`replay` 下一轮免费套回,每个 step 边界无差别。

这与 Hermes 的结构一致(同一个压缩函数挂在多个 checkpoint 上)。差别只在:Hermes 各处 mint 成本一致;我们把工具压缩的
LLM 成本**移出热路径**——`onToolExecutionEnd` 在后台急切算好,热路径只读结果,只剩 floor LLM 是 preflight 专属。

## `replay` → 门槛 → `reduceToBudget` —— 先还原,再度量,再继续削减

历史上这是一个 `derive(parts, store, budget)` 函数;现在拆成**三段**,分别落在三层——`replay`(L3)恒执行、门槛
(L5,`compactor-state`)只读锚 + 增量、`reduceToBudget`(L4)才真正削减。三段串起来仍是同一条"还原 → 度量 → 削减"
的逻辑,只是各段职责单一、可分别测试。

预算检查必须在还原之后:裸 parts 上量不出真实占用,因为它们无视了此前已经压过的部分。所以 `replay` 是**无条件**的,
不是受预算驱动的削减手段。

```
compact(parts, ctx, allowLlmFloor):
    # L3 —— replay(无条件、免费):重建「上次进行到哪」
    #   套用推进式 summary(把它覆盖的前缀折叠成一条),再逐 part 换入已存的压缩形态。
    replayed = replay(parts, store)

    # L5 —— 门槛(不重估整数组):只看 state.predictedTokens = 实测锚 + 增量
    if not state.shouldCompact(budget.trigger): return project(replayed)   # 仅靠还原就够了(或防抖中)

    # L4 —— reduceToBudget:仍超预算才继续。以真实的 predictedTokens 为**起点**,最老优先逐个套削减手段并存下来
    reduced = reduceToBudget(replayed, store, {shrink, summarize}, {budget, allowLlmFloor, predictedTokens}):
        for p in 最老优先 while tokens > budget.stop:
            p = shrink(p) or drop(p)      # shrink=读预处理(命中即用),miss→drop;从起点扣该 part 的削减量
        if tokens > budget.trigger and allowLlmFloor:
            summarize(最老前缀)           # FLOOR:仅 preflight;把最老前缀合并成一份推进式 summary
    return project(reduced)
```

为什么"无条件全量还原"是对的:对话只增不减,上一趟压掉的东西现在依然需要,所以把每一个已存形态都套回来永远安全,而且
让压缩保持**单调**(压过的仍压着)——单调即确定。`reduceToBudget` 里,`shrink` 是对工具预处理形态的**读取**(由
`onToolExecutionEnd` 用工具自己的 compactor 急切算好、写入共享 `task_tool_compaction`),两个边界都尝试、命中即用;
`drop`(换恢复指针)是免费、无损、永远兜得住的退路,shrink miss(预处理未就绪 / 输出太小未预压)时回落到它;
`summarize`(FLOOR)则是最后的地板,是唯一的同步 LLM,只有 `allowLlmFloor`(preflight)才走。

度量不重估整数组:`compact` 把 `state.predictedTokens`(实测锚 + 增量,见下文「真实 token 校准」)当作 `reduceToBudget`
的**起点**,削一个 part 就从起点扣掉它的削减量,故整条热路径上没有"把整个 parts 数组裸估一遍"的动作。

读取上,`compact` 起手会把该任务的全部快照一次性载入内存(暖一个 `Map<addressKey, entry>`),在 `replay` 批量套用——
还原是一次性的前置投影,绝不在预算循环里做逐 part 的惰性查表。

## 分级手段 ——(档位 × 作用域)的网格

压缩沿两个轴分级,`reduceToBudget` 最老优先地走这张网格,在当前成本偏好下挑能满足预算的最便宜格子。

**轴 A —— 档位**(按"留在上下文里的密度 × 计算成本"):

| 档位 | 手段 | 上下文里的损失 | 成本 | 恢复方式 |
| --- | --- | --- | --- | --- |
| R0 | 保留裸内容 | 无 | 0 | — |
| R1 | 换入已存的压缩形态(还原) | 小(保留要点) | 0(命中快照) | offload |
| R2 | drop 成指针(仅 **≥ 预压门槛** 的 tool part) | 上下文里只剩指针 | 0 | `view_tool_call` |
| R3 | 工具 LLM 压缩——在 `onToolExecutionEnd` **后台急切**跑好,reduce 时只读结果 | 小(保留要点) | reduce 时 0(LLM 成本落在工具完成的后台) | offload |

R1 和 R3 收敛成同一件事:**读一份已存的工具压缩形态**。工具压缩的 LLM 成本被移出 reduce 热路径——`onToolExecutionEnd`
在工具完成时急切跑好、写入共享 `task_tool_compaction`,`shrink` 在 reduce 时只命中读回(与 R1 无异)。于是 reduce 时的
抉择退化为 **R3-read(命中就用要点形态)vs R2-drop(没命中就换指针)**:命中即省空间又留要点;miss(预处理未就绪 / 无
compactor)才 drop,需要时经 `view_tool_call` 重取。**注意 R2/R3 只作用于 ≥ 预压门槛的 tool** —— 低于门槛的小工具本就
不预压,也**不单独 drop**(drop 它只是粗暴处置换微小收益),而是和 content/ephemeral 一样随 FLOOR 折叠。唯一留在 reduce 里的 LLM 是 turn 作用域的 summarize
**FLOOR**(见轴 B),只有 preflight 才走。正是"读预处理 + 保形要点"这一档让本引擎比 Hermes 更细——后者的廉价档只有
"确定性一行(丢要点)→ 全量 LLM 摘要"两级。

**轴 B —— 作用域**(按耦合):

- **单个 part** —— 工具调用:自足,可以单独换入或 drop。
- **整个 turn** —— 文本 / reasoning:轮内耦合(比如 Anthropic 的 reasoning 签名),只能整轮 drop 或摘要,不能拆开。

### 我们的 per-tool `compact`(工具的 R3 手段)比 Hermes 的好,保留它

Hermes 的廉价裁剪把工具结果换成一行确定性元数据(`[read_file] 1200 chars`),内容全丢了。我们的 per-tool `compact`
(`ServerToolConfig.compact`,例如 `tools/filesystem.compact.ts`)要丰富得多,作为引擎的工具 R3 手段沿用:

- **保形**——保留输出 schema(如 `FsReadFileOutput`),只替换内容字段,UI、模型、测试都还消费同一个类型(Hermes 那种
  一行会破坏结构);
- **保要点**——LLM 抽出用途、关键标识符、行号和大纲,不只是元数据,agent 往往不必重读;
- **可恢复**——裸 I/O 已 offload,压缩形态里带着 offload 指针;
- **按工具注册**——每个工具定义自己的压缩语义(不像 Hermes 那个约 19 分支的中心 switch)。结构化工具(grep/glob/ls)
  用确定性的 top-N 切片,便宜且不动 LLM;非结构化工具(read/write/edit)才用 LLM 摘要。

所以引擎的工具阶梯是:R2 drop 成指针(廉价退路)→ R1/R3 per-tool `compact`(保形、保要点、可恢复)。**不要**把它退化成
Hermes 那种一行。

## 地基:仅有的两样物理事实

1. **`task_message`** —— 不可变、只追加的裸历史,是重推的关键帧源。
2. **快照 store** —— 只追加,可跨轮、跨任务复用。里面两类条目:一类是**内容寻址**(按 `toolCallId` 或内容 hash)的
   不可复现 LLM 产物(工具压缩、摘要),占绝大多数;另一类只有唯一一条固定 key 的运行时元数据 `meta:anchor`
   (跨轮的**真实锚** `prevRealTokens` = 上一 turn 末实测的整份 prompt + output)。后者是实测量、不是 LLM 产物,搭在这里
   只因为这是 唯一现成的、持久且跨平台的任务级 store;它只是个廉价的精度提示,丢了顶多回落到冷估算(锚记 0 → 门槛
   退化为纯增量估算),对正确性从不承重。

除此之外全是纯派生。**决策从不落库,每次都从 `(裸历史, store, budget)` 重新推导**。这正是还原为何便宜、以及为何不会
有"陈旧决策"这类 bug 的原因——决策永远跟着当前预算走。那条持久化的 `meta:anchor` 是精度提示而非决策,丢了也只是
优雅退回裸估算。

## 正确性契约

1. **地址与消息源无关。** 同一段逻辑内容,不管从 UIMessage 还是 ModelMessage `reconstruct`,都得到相同地址(工具按
   `toolCallId`,文本按规范化后的 hash)。这是"一个操作、两个消息源"成立的根据,由往返保真测试守护。
2. **往返忠实。** `project`(重新分组 → `convertToModelMessages`)保持 provider 结构不变——工具调用与结果的配对、
   reasoning 签名等(见 `__tests__/roundtrip-fidelity`)。
3. **`replay` / `reduceToBudget` 是纯函数**,对 `(parts, store, budget)`(reduce 另加真实起点 `predictedTokens`)确定,
   决策不落库。
4. **新 mint 的 LLM 产物必须落库。** summarize FLOOR **一定要** `store.put`(否则下一次 `compact()` 无法还原它);工具压缩的
   mint 由 `onToolExecutionEnd` 落 `task_tool_compaction`(`shrink` 只读回、不产新物)。`replay` 和 `drop` 也不产生需要新存的
   东西(`drop` 存的是恢复指针,裸内容仍在 `task_message`)。

## 为什么 preflight 从裸历史重推,而不是"接着 step 视图往下走"

step 视图是被廉价压过的:它持有的是指针 drop 而非摘要,已经把裸内容指针化掉了。preflight 要做的恰恰是 step 做不到的
那种"更好的" LLM 摘要,而摘要要做得好就需要裸内容,所以它从 `task_message` 重建。这并不浪费:store 缓存了此前 mint 的
全部内容,所以 preflight 的 `replay` 会免费还原旧摘要,只 mint 新增的那一段(迭代链)。每轮都从干净的关键帧出发,避免
了误差累积和用旧预算做出的陈旧决策。

## 相对早先的 turn(rolling)引擎甩掉了什么

| turn(rolling)引擎 | 本引擎 | 原因 |
| --- | --- | --- |
| 每轮 turn 末入队后台 rolling 摘要 job | 移除;preflight 按需跑 floor 摘要 | 这是 checkpoint 模型,不是拦截器 |
| rolling 靠滞后锚保留近期若干轮 | 预算门控的 `reduceToBudget` | 由压力触发,而非按轮数 |
| `RAW_WINDOW_BUDGET_RATIO = 0.25` 的静态上限 | `reduceToBudget` 里预算驱动的边界 | 上限跟随真实压力浮动 |
| step 按 `chars/4` 粗估门控 | provider 真实锚 + 只估增量 | 更准、不抖动 |
| 靠 message-id(`toUIMessages` 会重铸) | 内容地址,不依赖 message id | 与消息源无关,id 来源问题消失 |

## 与 Hermes §10 防御层的对照

Hermes 部署了 6 层"成本从低到高"的防御。逐层对照本引擎(已核对代码):

| Hermes §10(成本低 → 高) | 本引擎 | 状态 |
| --- | --- | --- |
| **层 1** 工具输出**在执行时**截断(根因,占尾部膨胀约 80%) | `read_file` limit=500 · `grep` maxMatches=1000 · `glob` maxResults=1000 · `execute` 首尾各留、共 30K(`capShellOutput`)· 搜索类工具 maxResults | ✓ |
| **层 2** 估算精度(图片扁平化 + 工具调用信封) | `estimateTokens`(图片扁平 ✓,逐消息/逐块 ✓) | ✓ |
| **层 3** 廉价裁剪(去重 + 确定性一行,不动 LLM) | `replay` 还原 + R2 `drop` + 确定性切片(grep/glob/ls) | ✓(更细) |
| **层 4** 剥离历史媒体(改写 payload) | 不需要 —— 本项目媒体全走 path 引用(上传 path 化、BUA 截图为 tool 结果/亦转 path),位置寻址的内联 data-url 媒体不存在,故无历史二进制可剥;path 引用小且可 `read_file` 重读,保留 | N/A |
| **层 5** provider 拒绝 → 强制压缩 | `ContextLengthError` → error-recovery 重跑 preflight | ✓ |
| **层 6** 承认失败 | `reduceToBudget` 返回显式 `exhausted`;`compactStep` 据此抛 `ContextLengthError` | ✓ |

层 1(执行时截断)现已在核心工具上补齐:`read_file`/`grep`/`glob`/搜索早已截断,`execute`(shell)后来补上首尾各留、
共 30K 的截断(`shell.tool.ts` 的 `capShellOutput`),这是最后一个未截的高产出源。它属于工具层防御(在引擎上游),所以
住在工具里、不在引擎。

**真实 token 校准(对应 Hermes §1.2「优先用真实用量」)已完成**,turn 内与跨轮都覆盖。实现从早期的"offset(真实 −
估算)"改成了更直接的**「实测锚 + 只估增量」**(见 `compactor-state.ts`):

- **原理。** `compactor-state`(L5)不靠"整体重估"来门控,而是维护
  `predictedTokens = prevRealTokens + increment`:
  - `prevRealTokens` —— 上一步实测的整份 prompt + output(`usage.inputTokens + usage.outputTokens`,**含真实 overhead 与
    output,不减**;直接从 usage 取,零估算)。
  - `increment` —— **唯一**要估的量,即发出前拿不到真实值的那截:turn 内 = 本步工具结果的 char 估,turn 起手 = 新用户
    输入的 char 估。overhead / output 都已算进 `prevRealTokens`,不进 increment。

  `predictedTokens` 一处三用:门槛判断的数(`shouldCompact`)、`reduceToBudget` 的真实**起点**(边削边扣削减量)、
  以及 agent-loop 读作 admin 遥测的 `predictedTokens`,故门槛与 reduce 都不重估整数组。大头(旧的、不变的部分)整体锚在
  真实值上,只剩新增量是纯估算。冷启(首 turn、尚无 usage)→ 锚记 0,`predictedTokens` 退化为纯增量。
- **引擎在全 prompt 空间工作。** 因为锚是实测 `totalTokens`、已含真实 overhead,引擎侧的预算故意**不扣** overhead
  (`computeBudgetPolicy(deps, { instructionsTokens: 0, toolsTokens: 0 })`);再扣一个估算 overhead 会把偏差引回来。
- **turn 内(step 到 step):** `agent-loop` 的 `onStepEnd` 每步调 `StepCompactor.observeUsage(usage, increment)`——用
  usage 立真实锚、把本步工具结果的估算作为下一步的 `increment`,下一步就锚在真实用量上、只估新出的工具输出。
- **跨轮(turn 到 turn):** `finalizeTurnCompaction`(独立函数,已从引擎脱出;消息落库后由 caller 调)据末步真实 usage 写
  `meta:anchor`(`prevRealTokens = input + output`);下一轮 `runPreflight` 调 `state.seedAnchor(prevRealTokens, tailUserTokens)` 种回来,于是 preflight 锚在
  上一轮最后的真实用量上、只估新的用户输入。锚活在真实 token 空间,即便模型或开销变了也能跨轮沿用。

## 刻意不做的(是设计取舍,不是遗漏)

- **工具输出去重(Hermes 层 3 的 dedupe)。** 在"压力触发 + 最老优先 drop"模型下收益边际——更老的那份重复反正先被
  drop,而 per-tool 保形 `compact` 也已经把重读内容缩小了。不值得单开一趟。
- **Hermes 那套重型交接框定(§1.6 的 SUMMARY_PREFIX / END 标记 / "latest WINS")。** 本引擎用最小框定——
  一个 `## Task Context` 头(`makeSummaryPart` / `TASK_CONTEXT_HEADER`):存时不带头,渲染时加上,折叠上一代摘要时再
  剥掉。"回应最新消息"的信号是结构性的(当前用户轮在尾部、摘要头之后)。项目刻意没采用 Hermes 更强的反注入框定。

## 文件结构

代码按一个显式的 **L1–L6 分层模型** 组织(层号见各文件头注),越低层越纯、越无副作用:

```
part-message.ts      L1 —— 类型 + 内容寻址(PartAddress / addressKey / hashText,用 node:crypto),
                     以及 SDK 消息 ↔ PartMessage 的双向转换(toPartMessages / projectToModelMessages)
snapshot-store.ts    L2 —— 内容寻址的统一 store(part / summary / anchor 三类条目)
reducers.ts          L3 —— 纯 reducer + replay 投影:R2 `drop`(换恢复指针)、`replay`(套用已存形态,
                     含折叠推进式 summary)、`makeSummaryPart`;注入契约 `ReduceDeps`(shrink / summarize)也定义在此
tool-shrinker.ts     shrink reducer(read-through):读 ToolCompactor.findCompactedPart(由 onToolExecutionEnd 急切写入
                     共享 task_tool_compaction),命中包成快照;miss → null → 回落 drop。不自己跑 LLM
summarizer.ts        FLOOR 兜底 `summarize`:复用 rolling 摘要宪法,主→兜底→静态三级 + Σ-cap 降级阶梯
compactor-state.ts   L5 —— 实测锚 + 只估增量(predictedTokens)+ 防抖(经 observeUsage
                     喂真实锚,对外 predictedTokens)。
compact.ts           L4 `reduceToBudget`(最老优先的预算削减:度量 → 削减 → floor)+ L6 `compact` 流水线;
                     `compactStep` 罩在 `compact(parts, ctx)` 上;`runPreflight` = replay 恢复有界 checkpoint + 种锚,不 reduce
engine.ts            CompactionEngine 适配(纯 in-loop):buildTurnInput → 实测 overhead + runPreflight(有界 M0);
                     createStepCompactor().apply → compactStep(每步含 step0;非 ContextLengthError 降级到 raw);
                     onToolExecutionEnd → 急切预压写 task_tool_compaction。turn 末真实锚已移出引擎(见 ../finalize.ts)
__tests__/           往返保真 · reduce 确定性 · 跨轮还原 · 防抖
```

## 尚未定的开放项

1. **边界稳定性(缓存)。** `reduceToBudget` 每轮重新决策,压缩边界可能漂移,导致 prompt 缓存未命中。可选优化:给边界
   锚做快照(加迟滞)以稳定缓存。这是优化、**不是**正确性问题,应与纯 `reduceToBudget` 分开实现。
2. **预压 miss 的可观测性。** 对 **≥ 预压门槛** 的 tool,`shrink` read-through miss 会回落到 `drop`,但"预处理未就绪
   (同轮竞态)"与"本就无 compactor"两种 miss 目前无从区分——都汇进 drop 计数。(低于门槛的小工具**不**进这条——它们
   不单独削减、随 FLOOR 折叠。)若要评估预压命中率、调 `TOOL_PRECOMPACT_THRESHOLD`,需给两种 miss 分别打点。属观测
   增强,**不是**正确性问题。
