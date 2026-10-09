# Studio —— agent 设计与发布(设计草案)

> 让产品同学在一个地方完成 agent 的 **编辑 → 看懂组成 → 试用 → 测试 → 发布 / 灰度 / 回滚**。交互已用原型定稿
> (<https://claude.ai/artifact/9BLJ2JHZJZro9qmMUG15aZ> v10);本文回答"落到这个代码库要怎么做",并列出需要拍板的决策。
>
> 状态:**草案,§9 的决策待确认**。范围只有 agent(DB `agent` 行);scenario(`scenario-registry.ts`)与发现页卡片
> (`featured_scenario`)不在 Studio 内。

---

## 0. 一句话结论

先做一个纯函数 `buildEffectiveAgentConfig(spec, ctx)`,**运行时和 Studio 预览共用它**,保证"看到的就是跑的";
版本管理的单位是**整份 AgentSpec 快照**(不只是指令文本);发布时把线上版本写回 `agent` 行,让现有所有读取方零改动;
测试集与灰度在此之上叠加。但第一步之前必须先解决 §1:**编辑器暴露的 agent 字段,有一半在运行时不生效**。

---

## 1. 现状:编辑器里的字段,一半在运行时不生效

和某个 agent 对话走 `run-chat-turn.ts`。逐个字段核对运行时是否真的读取(2026-09-26,`main`):

| 字段 | 专家编辑器可编辑 | 运行时 | 依据 |
| --- | :-: | --- | --- |
| `instructions` | ✓ | ✓ 拼进 `## Agent Instructions` | `run-chat-turn.ts:249,307` |
| `modelId` | ✓ | ✓ | `run-chat-turn.ts:185` |
| `tools` | ✓ | ✓ 与基础工具集取交集;为空则用全部基础工具 | `chat-turn-helpers.ts:buildChatToolKeys` |
| `config.skills` | ✓ | **✗** 技能按**用户**范围加载 | `view-skill.tool.ts` → `defaultSkillScopes(userId)` |
| `config.mcpServerIds` | ✓ | **✗** 连接的是**用户**的 MCP | `agent-config-service.ts:connectMcpTools(userId, …)` |
| `config.temperature` / `topP` | ✓ | **✗** 无读取方 | 仅 `expert-editor-page.tsx` |
| `config.maxSteps` | ✓ | **仅子代理**生效;主对话用档位值 | `agent-config-service.ts:258` vs `:171` |
| `config.conversationStarters` | ✓ | 仅展示 | `experts-page.tsx:640` |
| `agent_prompt` / `activePromptId` | API 有,无 UI | **✗** 执行读 `agent.instructions` | `backfill-agent-instructions.ts` |

这对 Studio 是根本问题:Studio 的核心承诺是"组成视图 = 实际运行",如果"技能"页勾选的东西对运行没有影响,
整套设计就不成立。**每个 ✗ 字段必须二选一:接通,或者从编辑界面删掉**(决策 D1)。

---

## 2. 范围

| 做 | 不做 |
| --- | --- |
| 系统 agent(`ownerId = null`)的编辑、试用、测试、发布、灰度、回滚 | 用户的个人 agent(沿用现有专家编辑器) |
| 组成视图(真实的 `instructionsBuilder` 分层) | scenario 的查看与编辑(工程维护) |
| 测试集 + LLM 评判 + 发布门槛 | 发现页卡片管理(如需要,放 Admin) |
| 按版本的运营指标 | 桌面端(Studio 只在 web-admin) |

---

## 3. 架构

```
                 ┌──────────────── @aibuddy/core ────────────────┐
  AgentSpec ───▶ │ buildEffectiveAgentConfig(spec, ctx)  (纯函数) │ ──▶ EffectiveAgentConfig
  (草稿/版本)    │   工具集 · 被移除的工具及原因 · 子代理 · 模型   │       │
                 │   · 步数上限 · 系统提示词各段                    │       │
                 └─────────────────────────────────────────────────┘       │
          ┌───────────────────────────────┬──────────────────────────────┤
          ▼                               ▼                              ▼
   run-chat-turn(真实对话)       Studio 预览接口(组成视图)       Studio 试用 / 测试集运行
```

### 3.1 `buildEffectiveAgentConfig`

- **位置**:`packages/core/src/services/agent/effective-agent-config.ts`。命名按项目规则用 `build`(多来源组合,
  结果不存储)。
- **输入**:`AgentSpec`(见 3.2)+ 上下文(档位配置、全局设置、工具注册表、可见技能)。**不做 IO**,调用方负责
  取数,这样才能对一份**未保存的草稿**做预览,也便于单元测试。
- **输出**:最终 `toolKeys`;被移除的工具及原因(例如 `knowledge` → 知识库子代理);子代理;模型及来源
  (agent / 全局默认);步数上限及来源(agent / 档位);系统提示词分段 `[1] [2] [2.5] [3] [4]` 的内容与 token 估算。
- **迁移方式**:`run-chat-turn` 里现有的工具组合(`buildAgentRuntime` + `buildChatToolKeys`)改为调用它,
  行为不变。单测锁定"同一输入,预览与运行时产出一致"。

### 3.2 AgentSpec —— 被版本化的单位

Studio 编辑、测试、发布的都是这一个对象:

```ts
interface AgentSpec {
  name: string; description: string | null; avatar: string | null;
  instructions: string;
  tools: string[];            // 工具 config key
  skills: string[];           // 取决于 D1
  modelId: string | null;     // null = 跟随全局默认
  maxSteps: number | null;    // null = 跟随档位;是否对主对话生效取决于 D1
  conversationStarters: string[];
}
```

放在 `@aibuddy/common/types`,Zod schema 放 `schemas/`。D1 删掉的字段不进 AgentSpec。

---

## 4. 数据模型

### 4.1 版本(决策 D2)

**建议:新建 `agent_version`,不扩展 `agent_prompt`。** `agent_prompt` 只有 `content` 一列,要承载整份配置就得
全部重来,且它的 `score` / `contentZh` 语义与 Studio 不符。

```
agent_version
  id, agent_id → agent, version int        -- (agent_id, version) 唯一
  status: draft | published                 -- 每个 agent 最多一个 draft(自动保存覆盖它)
  spec jsonb (AgentSpec)
  note text, created_by, created_at, published_at

agent 新增列
  live_version_id, canary_version_id, canary_percent int
```

**关键设计:发布时把线上版本的 spec 写回 `agent` 行现有的列**(`instructions` / `tools` / `modelId` / `config`)。
这样子代理构建、专家列表、桌面端等现有读取方**一行都不用改**;只有对话入口在命中灰度时读取 canary 版本的 spec。

`agent_prompt` 的已有数据:写一次性脚本转成 `agent_version`,然后删除 `agent_prompt` 表和 `/prompts` 路由
(本周已先修复这组路由只校验登录的权限漏洞,见 `agent-prompt-service.test.ts`)。

### 4.2 测试集

```
agent_test_case    id, agent_id, prompt, criteria jsonb [{id, text}], source_message_id?, created_by, created_at
agent_eval_run     id, agent_id, baseline_version_id, candidate_spec jsonb, candidate_spec_hash,
                   status: queued | running | done | failed, summary jsonb, created_by, created_at, finished_at
agent_eval_result  run_id, case_id, side: baseline | candidate, reply jsonb, verdicts jsonb [{criterionId, pass, reason}],
                   tokens, credits
```

- `candidate_spec_hash` 用来判断"测试结果是否过期":草稿当前的 hash 和最近一次运行的 hash 一致,才允许发布。
- 评判:每条期望做一次二值判断并给出理由,复用 Admin → Tasks 现有的 LLM-as-judge 调用方式。
- 运行放后台队列,前端轮询进度;离开页面再回来能恢复。

### 4.3 按版本统计(决策 D4)

- 每条 agent 回复把版本号写进 `chat_message.metadata.agentVersionId`。
- **好评率目前没有数据源**:点赞 / 点踩只存在 task 消息上(`task.ts:83` 的 `feedback`),聊天消息没有。
  需要给 `chat_message` 加 `feedback` 列。
- 成本:`model_usage` 需要能按 agent 版本聚合(加列,或经 message 关联),在 D4 一起定。

---

## 5. 灰度

- **按会话固定分桶**:`hash(conversationId + agentId) % 100 < canary_percent` 命中 canary。不需要存分配结果,
  同一个会话始终落在同一个版本,不会中途换版本。
- **全量发布**:`live_version_id ← canary`,清空 canary,并把 spec 写回 `agent` 行。**停止灰度**:清空 canary。
  **回滚**:`live_version_id ← 旧版本` 并写回。三个动作都只改指针,不复制数据。
- 首次发布没有线上版本,直接全量。

---

## 6. 接口

挂在 `/api/admin/studio`,路由只做 `h()` 声明和 service 调用。

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/agents` | 首页:agent 列表 + 线上 / 灰度 / 草稿状态 + 待处理项 |
| POST | `/agents` | 新建(空白 / 模板 / 复制) |
| GET / PUT | `/agents/:id/draft` | 读取 / 自动保存草稿 |
| POST | `/preview` | 输入 AgentSpec,返回 EffectiveAgentConfig(不调用模型) |
| POST | `/agents/:id/try` | 用草稿试用一轮(真实执行,不计入用户额度,标记为 studio 来源) |
| GET / POST / PATCH / DELETE | `/agents/:id/cases[/:caseId]` | 测试用例 |
| POST / GET | `/agents/:id/eval-runs[/:runId]` | 发起 / 查询评测 |
| GET | `/agents/:id/versions` | 版本列表 + 按版本指标 |
| POST | `/agents/:id/publish` | 发布(`scope: canary \| all`,必填 note;后端校验测试 hash 与检查项) |
| POST | `/agents/:id/rollout` | 全量 / 停止灰度 / 回滚 |

---

## 7. 权限

在现有 RBAC 中新增两个权限:`studio.edit`(编辑、试用、测试)与 `studio.publish`(发布、灰度、回滚)。
service 层校验,不在路由里判断。第一阶段只授予 admin 角色。

---

## 8. 分阶段交付

| 阶段 | 内容 | 新表 | 完成标准 |
| --- | --- | :-: | --- |
| **M1** | D1 落地;`buildEffectiveAgentConfig` + 运行时切换;预览接口;Studio 首页 + 构建页(编辑 + 组成 + 试用) | 无 | 预览与运行时一致的单测;可以编辑现有 agent(直接改 `agent` 行)并试用 |
| **M2** | `agent_version`;草稿自动保存;查看改动;发布(全量);回滚;`agent_prompt` 迁移并删除 | 1 + 列 | 发布 / 回滚可逆;迁移脚本在空库和现有数据上都跑通 |
| **M3** | 测试集 + 评测运行 + 发布门槛 | 3 | 草稿改动后未重跑测试不能发布 |
| **M4** | 灰度分桶;按版本指标;聊天消息反馈 | 列 | 灰度期间首页和版本页显示两个版本的对比数据 |

每一阶段的 schema 改动都按项目规则生成并提交 migration(`db:generate`,审查 SQL,与 schema 一起提交)。

---

## 9. 待确认的决策

| # | 问题 | 建议 |
| --- | --- | --- |
| **D1** | §1 中不生效的字段怎么处理 | **技能**:接通(限定为 agent 勾选的技能,组成视图里的技能目录才成立)。**MCP**:从 Studio 删除(MCP 是用户各自授权的,agent 级语义不清)。**temperature / topP**:删除。**maxSteps**:接通到主对话。**开场建议**:保留,它本来就是展示字段 |
| **D2** | 版本表 | 新建 `agent_version`;发布时写回 `agent` 行;迁移后删除 `agent_prompt` |
| **D3** | 试用的执行载体 | 用一个 studio 专用的会话,复用 `run-chat-turn`,不进用户的会话列表,不扣用户额度 |
| **D4** | 按版本指标的数据源 | `chat_message.metadata.agentVersionId` + 新增 `chat_message.feedback`;成本聚合方式随 M4 定 |
| **D5** | 权限粒度 | `studio.edit` / `studio.publish` 两个权限,第一阶段只给 admin |

---

## 10. 不做什么

- 不做可视化流程编排:执行模型是 agent-loop 加工具,不是 DAG。
- 不开放编辑平台核心段(`MAIN_INSTRUCTIONS`)和内置子代理:它们属于引擎,跟随代码审查。
- 不在 Studio 里编辑 scenario。第二阶段如有需要,再考虑给 scenario 的说明与模型加数据库覆盖层。
- 不做多人实时协同编辑:第一阶段只提示"谁在看",保存以最后一次为准。
