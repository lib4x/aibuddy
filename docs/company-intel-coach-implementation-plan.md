# 商机情报官(Company Intel Coach)实现计划

> 把「商机雷达 · 公司信息补全」从**两条 fire-and-forget 富化 pass**(enrich / deep_enrich)重构为
> **一个交互式 agent 情报对话**,与已上线的**求职 job-coach
> 1:1 同构**。用户在公司 360 里看着它工作、用建议动作(suggest_actions)推进; 富化过程写在 **skill**(playbook +
> references)里、按需 `view_skill` 加载;起手读现有 `sectionStatus` 做到**不重复、不覆盖**;无源诚实标待补、绝不编造。
>
> **本文件是待确认的实现计划,不含代码改动。确认后再动手。**
>
> **v2(校准):** career-coach 已改为**scenario 持久化 + 每回合 rehydrate + 共享 `/tasks/:id/messages`
> 流式**(域专属裸 SSE 路由已废弃), snapshot 改为 `hiddenTextPart` 注入种子消息,phase skill 合并为
> `playbook + references/*.md`。本计划已按此校准。
>
> **v3(重新评估,matching 已开发结束):** 核心原则 —— **我们是在为 Agent 准备 context,让 agent 主导和完成任务**。据此重审:
> ① **workbench 工具几乎不用动**(见 §2b),它们已经是"准备 context + agent 主导"的;② **代码绝不算 gap / 决定 routing**
> ——填哪些、走哪条源全由 agent 读 `get_company` 的 status 自己定,代码只准备 context(bindings + loadout +
> hiddenTextPart 快照); ③ **scenario.instructions 必须英文 + 纯任务简报 + 不声明身份**(base
> MAIN_INSTRUCTIONS 才是唯一 "You are Aibuddy"+安全层),§3 已按此重写。

---

## 0. 一句话

镜像 job-coach 那套已跑通的交互式 coach:薄框架 + playbook skill + `suggest_actions`,scenario 以 `{kind,bindings}`
持久化在 task 上、每回合由 `rehydrateScenario` 还原(**无域专属流式路由**),启动是一个 find-or-create 服务 +
`hiddenTextPart` 种子快照,加一个 `intelTaskId` 回链字段。**几乎全是接线,无新引擎、无新框架。**

---

## 1. 参照的已实现模板(career job-coach —— 逐件对照的真身,v2 现状)

| 构件                    | 文件                                                                                                                                                                            | 作用                                                                                                                                                                                                                   |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 交互 scenario           | `apps/server/src/services/scenario-registry.ts` → `jobCoachScenario`                                                                                                            | `toolKeys:["ask_user_question","view_skill","matching","career_coach","suggest_actions"]`(**不含 CORE / complete**);`instructions: JOB_COACH_INSTRUCTIONS`;`bindings:{candidateId,jobId}`                              |
| **scenario 还原(关键)** | `scenario-registry.ts` → `rehydrateScenario(descriptor)` + `apps/server/src/services/task-runner.ts` → `resolveScenario`                                                        | task 存 `metadata.scenario:{kind,bindings}`;**每回合**(inline SSE / WS / BullMQ worker)都 `rehydrateScenario` 还原完整 scenario。**这就是为什么不需要域专属流式路由**                                                  |
| 薄框架(稳定前缀)        | `packages/workbench/src/job-coach.ts` → `JOB_COACH_INSTRUCTIONS`                                                                                                                | phase-agnostic 的角色/流程/门控/底线;始终在缓存前缀里不重写。每阶段做法**不在这**,在 skill 里                                                                                                                          |
| phase skills            | `skills/job-coaching-playbook/`(overview + `references/*.md`,渐进加载:每阶段只读一份)+ `skills/mock-interview/`(独立,面试官角色)                                                | `view_skill` 按需加载进 message 尾部;切阶段不动前缀                                                                                                                                                                    |
| phase-action + 状态工具 | `packages/workbench/src/career-coach.tool.ts`(`career_coach` 组:`coach_get_state` 状态恢复 / `resume_suggest` / `resume_apply` …)                                               | 阶段动作 + 重开/压缩后**状态恢复**                                                                                                                                                                                     |
| 分析工具                | `packages/workbench/src/matching.tool.ts`(`matching` 组)                                                                                                                        | get_candidate / get_job / save_match,id 从 scenario.bindings 默认                                                                                                                                                      |
| 推进协议                | `packages/common/src/tools/suggest-actions.tool.ts` + core 的 `suggest-actions.tool.ts` / `init-tools.ts` / `stop-conditions.ts`                                                | 回合末给 1–5 chip(可 `disabled`+`reason`);调完即结束回合等用户;点 chip = 发预置用户消息                                                                                                                                |
| 生命周期服务            | `apps/server/src/services/career-coach-service.ts` → `openCoach`                                                                                                                | **find-or-create**(幂等,复用 `detail.match.coachTaskId` = 续接);`taskService.create(…, {scenario:{kind,bindings}})` **持久化描述符**;种子消息 = 可见 kickoff + `hiddenTextPart(buildCareerSnapshot)`;`patchCoach` 回链 |
| 种子快照                | `apps/server/src/services/career-snapshot.ts` → `buildCareerSnapshot`,包在 `hiddenTextPart` 里                                                                                  | 模型看得到、用户气泡只显 kickoff;起手即有真实上下文,不靠反问                                                                                                                                                           |
| 开对话路由              | `apps/server/src/routes/career.ts` → `POST /jobs/:id/coach`                                                                                                                     | 只 find-or-create 返回 `{taskId}`;**流式走共享 `POST /api/tasks/:id/messages`**(裸 SSE 反查路由已退役)                                                                                                                 |
| 数据回链                | `JobMatch.coachTaskId` / `coachPhase`(`talent.ts` · `patchCoach`)                                                                                                               | 记住这对的对话 → 重开即续接                                                                                                                                                                                            |
| 前端                    | `packages/app/src/pages/career/coach-conversation.tsx` + `packages/app/src/context/chat-actions-context.tsx`(chip→发消息)+ `packages/app/src/tools/components/career-coach.tsx` | 交互式对话渲染 + suggest_actions chip                                                                                                                                                                                  |
| 生成式卡片              | `packages/app/src/tools/components/matching.tsx`                                                                                                                                | save_match 从 `part.input` 渲染分析卡                                                                                                                                                                                  |

---

## 2. 目标架构(company intel coach)—— 一一镜像(v2 校准)

| career(已上线)                                                             | enrichment(要建)                                                                                      | 复用 / 新建                                                             |
| -------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| `jobCoachScenario(candidateId, jobId)`                                     | `companyIntelScenario(companyId)`                                                                     | **新** scenario 条目                                                    |
| `rehydrateScenario` 的 `case "job_coach"`                                  | `rehydrateScenario` 加 `case "company_intel"`                                                         | **新**一个 case(唯一的流式接线)                                         |
| `JOB_COACH_INSTRUCTIONS`(job-coach.ts)                                     | `COMPANY_INTEL_INSTRUCTIONS`(新 `packages/workbench/src/company-intel.ts`)                            | **新**薄框架                                                            |
| `job-coaching-playbook`(overview + `references/*.md`)+ `mock-interview`    | `company-intel-playbook`(overview + `references/{public-web,careers-site,gap-fill}.md`)               | **改造合并**现有 `company-enrich` + `company-deep-enrich` 进 references |
| `career_coach` 组(含 `coach_get_state`)                                    | **复用 `workbench` 组**;状态恢复用现有 `workbench_get_company`(= get_state)                           | **复用**,无需新工具组                                                   |
| `matching` 组                                                              | `workbench` 组(get*company / save*\* / upsert)+ `execute` + `tavily/exa`                              | **复用**(已 scoped by bindings)                                         |
| `suggest_actions`                                                          | 同一个                                                                                                | **复用**                                                                |
| `career-coach-service.openCoach`                                           | `company-intel-service.openIntel(userId, companyId)`                                                  | **新**服务(镜像)                                                        |
| `career-snapshot.buildCareerSnapshot` + `hiddenTextPart`                   | `company-snapshot.buildCompanyIntelSnapshot` + `hiddenTextPart`(可复用现有 `buildSnapshotBlock` 内容) | **新/搬**(现 `buildSnapshotBlock` 在 workbench.ts,抽出来)               |
| `POST /jobs/:id/coach`(仅开对话)                                           | `POST /companies/:id/intel`(仅开对话,返回 taskId)                                                     | **新**一条路由                                                          |
| 流式:共享 `/tasks/:id/messages`                                            | 流式:共享 `/tasks/:id/messages`                                                                       | **复用**,零新增                                                         |
| `JobMatch.coachTaskId` + `detail.match.coachTaskId` 直读                   | `Company.intelTaskId` + `companyDetail.intelTaskId` 直读                                              | **新**列(小迁移),**无反查**                                             |
| `coach-conversation.tsx` + `chat-actions-context.tsx` + `career-coach.tsx` | 360「信息」tab 镜像这三者                                                                             | **复用**渲染,新挂载点                                                   |
| `matching.tsx` save_match 卡                                               | `workbench.tsx`(`WorkbenchToolDetail`)save_dossier/save_research 卡,按需增强                          | **复用/增强**                                                           |

**核心结论不变:避免重复 / 历史轨迹 无需新账本。** 现有 `sectionStatus` 已编码
`public_exhausted`/`confirmed`;`hiddenTextPart(快照)` 起手注入。薄框架 +
playbook 只需明确写清"读状态 → 跳过 confirmed、别重搜 public_exhausted 的公网、改走招聘站"。

---

## 2b. workbench 工具如何调(重新评估 —— 结论:几乎不用动)

从"为 agent 准备 context、agent 主导"重审,workbench 工具**已经是这个模型**。逐工具:

| 工具                                                    | 现状                                                                          | 动作                                                                  |
| ------------------------------------------------------- | ----------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| `workbench_get_company`                                 | 返回身份+信号+dossier + **每段 status**;description 已写"用状态避免重复/覆盖" | **零改动**。这就是"准备 context"——agent 读它**自己判断**填什么/跳什么 |
| `save_research`(带 `exhaustedSections`)/ `save_dossier` | agent 自己记"填了什么/试过没找到";service 从不猜 merge(判断权在 agent)        | **零改动**                                                            |
| companyId 作用域                                        | 已由 `scenario.bindings.companyId` 默认(同 matching)                          | **零改动**                                                            |
| `find/upsert/record_signal`                             | 采集(ingestion),情报 coach 用不到(已有 scoped company)                        | 不进 intel loadout                                                    |

**唯一要斟酌的一处:** workbench 工具组的 `instructions()` 现返回 `WORKBENCH_WORKFLOW`(采集流程),而 matching 是返回
`""`、把过程交给 scenario/skill。对情报 coach,采集流程是噪音。对齐 matching 的干净做法:工具改
**role-neutral(`instructions:() => ""`)**,采集指引移到 `signal-scout` skill,富化指引放 `company-intel-playbook`
skill。**P0 可先留**(agent 有 scoped company 不会误用),但这是应对齐的方向(见 §7.8)。

**不做的事(agent 主导红线):** 代码**绝不**算 gap 集、**绝不**决定 routing(公网 vs 招聘站)。这些是 agent 读 `get_company`
的 status 自己定。代码只准备 context:`bindings` 锁公司 + 精简 loadout + `hiddenTextPart` 快照。

---

## 3. `COMPANY_INTEL_INSTRUCTIONS`(scenario.instructions · **英文任务简报,不声明身份**)

> 规则([Scenario instructions: English + no identity]):scenario.instructions 必须 **uniform ENGLISH** + 纯 **task
> briefing**,**绝不**再声明身份(base `MAIN_INSTRUCTIONS` 才是唯一 "You are
> Aibuddy"+安全层)。稳定、phase-agnostic、留在缓存前缀;每阶段的详细做法在 playbook skill 里(view_skill),别写进来。

```
An interactive company-intelligence session, scoped to one company (companyId defaults from the run scope — omit it on every workbench_* call).

Goal: progressively complete this company's 360 dossier from the cheapest reliable source — without redoing or overwriting work already done, and without inventing anything.

First, read state. Call workbench_get_company; its per-section status is your memory:
- confirmed: human-locked — never overwrite or redo.
- public_exhausted: public web already tried and empty — do NOT re-search the web; go to the company's own careers site.
- pending / empty: never attempted — fair to fill.
Skip what is confirmed or freshly filled, and briefly say what you are skipping and why.

Load the playbook before acting: view_skill("company-intel-playbook") for how each section is sourced (public web / careers site / no public source) and the honesty rules. Progressive-load only the reference you need.

Progress the conversation with suggest_actions: after each unit of progress, offer 1–5 next-step chips; gate any that need a prerequisite with disabled + reason (e.g. salary bands need careers-site data). Then end the turn and wait for the user.

Honesty is non-negotiable:
- Cite only real content from the dossier, filed signals, or the careers site — never fabricate.
- Self-serve missing data (get_company / search / execute) — never re-ask the user for data you can fetch yourself.
- Recover state by re-reading get_company after a reopen/compaction — do not reconstruct from memory.
- For values with no reachable public source (salary bands, reviews, headcount trend, reporting chain): draft from internal data and have the user confirm, or mark for manual entry — do not invent. Login-walled sites (LinkedIn, 脉脉, BOSS直聘, 看准) are permanently out of scope.
Keep it short and actionable.
```

---

## 4. 分阶段实现

### Phase A —— 后端骨架(镜像 v2 career-coach)

1. `packages/workbench/src/company-intel.ts`:导出 `COMPANY_INTEL_INSTRUCTIONS`;`index.ts` 导出。
2. `scenario-registry.ts`:新增 `companyIntelScenario(companyId)`(loadout 见 §2);**在 `rehydrateScenario` 加
   `case "company_intel"`**;删除 `deepEnrichScenario` **及其 `rehydrateScenario` case**(`enrichScenario` 去留见 §7)。
3. `apps/server/src/services/company-snapshot.ts`:`buildCompanyIntelSnapshot(company, detail)`(搬现有
   `buildSnapshotBlock` 内容)。
4. `apps/server/src/services/company-intel-service.ts`:`openIntel(userId, companyId)` —— find-or-create(读
   `companyDetail.intelTaskId`
   幂等)、`taskService.create(…, {scenario:{kind:"company_intel", bindings:{companyId}}})`、种子 = 可见 kickoff +
   `hiddenTextPart(buildCompanyIntelSnapshot)`、`patchIntel` 回链。**镜像 career-coach-service。**
5. `apps/server/src/routes/workbench.ts`:新增 `POST /companies/:id/intel`(返回 `{taskId}`);**删**
   `POST /companies/:id/deep-enrich` + `buildDeepEnrichPrompt`。**不加流式路由**(走共享 `/tasks/:id/messages`)。

### Phase B —— playbook skill

6. 新建 `skills/company-intel-playbook/`(SKILL.md 总览 + `references/{public-web,careers-site,gap-fill}.md`),把现有
   `skills/company-enrich` / `skills/company-deep-enrich`
   的内容并进 references(诚实纪律、routing);**删/归档**这两个旧 skill(或保留给 fire-and-forget
   `enrichScenario`,视 §7)。参照 `skills/job-coaching-playbook/` 的组织方式。

### Phase C —— 前端 360「信息」tab

7. 镜像 `pages/career/coach-conversation.tsx`:360「信息」tab 先 `POST /companies/:id/intel` 拿 taskId,再用同款对话组件 +
   `chat-actions-context`(chip→发消息),transport 指向**共享** `/api/tasks/:taskId/messages`。**复用,不新做 UI。**
8. 入口:认领商机即 `openIntel`(幂等);360「信息」tab 打开即续接。

### Phase D —— 生成式卡片

9. 核对 `packages/app/src/tools/components/workbench.tsx` 的
   `WorkbenchToolDetail`:save_dossier/save_research 渲染成有信息量的卡(情报全景/招聘/薪酬草稿);不足按 `matching.tsx`
   save_match 做法从 `part.input` 增强。
10. 确认 `suggest_actions` 的 chip 客户端渲染 + 点击发消息(job-coach 已用,应现成;核对 `client-tool-configs.tsx` +
    `chat-actions-context.tsx`)。

### Phase E —— 退役 / 收敛旧路径

11. 删除 `deepEnrichScenario`(+ rehydrate case)、`POST /companies/:id/deep-enrich`、`buildDeepEnrichPrompt`。
12. `dossier-draft-service.ts` + `POST /companies/:id/dossier/draft`:薪酬草稿并入 coach → 同步端点可退役(§7 决策)。
13. 手动 `PATCH /dossier` / `/research`:保留作对话外直接编辑(§7 决策)。
14. 若有存量 intel task,参照 `apps/server/scripts/backfill-coach-scenario.ts` 写一个 backfill 把
    `{kind:"company_intel"}` 补到 `task.metadata`(仅当需要迁移存量时)。

---

## 5. 数据改动

- **`apps/server/src/db/schemas/workbench.ts`**:`company` 加 `intel_task_id`(可空)+ 可选 `intel_phase`。镜像 `talent.ts`
  的 `coachTaskId`。**小迁移。**
- **mapper / `WorkbenchService.getCompanyDetail`**:`companyDetail` 带上 `intelTaskId`(供 openIntel 幂等 + 360 直读);加
  `patchIntel(companyId,{intelTaskId,intelPhase})`。**无 reverse-lookup**(career 也已去掉)。
- **`Company` / `CompanyDetail` 类型(@aibuddy/common)**:加 `intelTaskId?` / `intelPhase?`。
- **不新增 `attempts[]` 账本**(P0):复用 `sectionStatus`。field 级更细粒度列为后续增强(dossier jsonb 内扩展,无迁移)。

---

## 6. Files touched(避免遗漏)

| 文件                                                                                                               | 动作                                                                                                     |
| ------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------- |
| `packages/workbench/src/company-intel.ts` + `index.ts`                                                             | 新:`COMPANY_INTEL_INSTRUCTIONS`                                                                          |
| `apps/server/src/services/scenario-registry.ts`                                                                    | 加 `companyIntelScenario` + `rehydrateScenario` 的 `case "company_intel"`;删 `deepEnrichScenario`(+case) |
| `apps/server/src/services/company-snapshot.ts`                                                                     | 新:`buildCompanyIntelSnapshot`(搬 `buildSnapshotBlock`)                                                  |
| `apps/server/src/services/company-intel-service.ts`                                                                | 新:`openIntel`(镜像 career-coach-service)                                                                |
| `apps/server/src/routes/workbench.ts`                                                                              | 加 `/companies/:id/intel`;删 `/deep-enrich` + `buildDeepEnrichPrompt`(+ 视 §7 清理 fire-and-forget)      |
| `packages/workbench/src/workbench-service.ts` / `-repository.ts`                                                   | `getCompanyDetail` 带 `intelTaskId` + `patchIntel`                                                       |
| `apps/server/src/db/schemas/workbench.ts` + `mappers/workbench-mapper.ts`                                          | 加 `intel_task_id`(+`intel_phase`)+ 迁移 + 映射                                                          |
| `packages/common/src/types/workbench.ts`                                                                           | `Company/CompanyDetail.intelTaskId?`                                                                     |
| `skills/company-intel-playbook/`(SKILL.md + references/\*)                                                         | 新;并入并删旧 `company-enrich`/`company-deep-enrich`(视 §7)                                              |
| `packages/app/src/pages/workbench/**`(360「信息」tab)                                                              | 镜像 `coach-conversation.tsx`,transport 指向 `/api/tasks/:id/messages`                                   |
| `packages/app/src/tools/components/workbench.tsx`                                                                  | 核对/增强 save 卡片                                                                                      |
| `packages/app/src/api/modules/workbench.ts` + `contracts/workbench.contract.ts` + `hooks/queries/use-workbench.ts` | 加 `openIntel`                                                                                           |
| `packages/app/src/i18n/locales/{en,zh}/workbench.json`                                                             | 入口 / chip 文案                                                                                         |

> **无需新工具注册**:`ask_user_question / view_skill / workbench / execute / tavily / exa / suggest_actions`
> 全部已注册。**无需新流式路由**:共享 `/tasks/:id/messages` + `rehydrateScenario`。

---

## 7. 待你拍板的产品决策(动手前需确认)

1. **`/confirm` 自动富化的去留**:(a)保留 fire-and-forget `enrichScenario`
   做**廉价首轮**(身份+结论,喂雷达初判),情报官对话做深挖;(b)废弃,确认后只建 intel task 不自动跑。**建议 (a)**(则
   `company-enrich` skill 也暂留)。
2. **情报官从哪发起**:认领商机即 `openIntel`(幂等),360「信息」tab 打开即续接。**建议如此。**
3. **`intelTaskId` 挂在哪**:`company` 行(和 `JobMatch.coachTaskId` 对称,最简)。**建议 company 行。**
4. **薪酬 HITL**:用 `suggest_actions`「确认薪酬草稿」chip(job-coach 同款,loadout 不含 confirm)。**建议 chip。**
5. **手动 `PATCH /dossier` `/research` 去留**:保留作对话外直接编辑。**建议保留。**
6. **`dossier-draft-service` 退役**:并入 coach 后删。**建议删。**
7. **playbook 组织**:合并成一个 `company-intel-playbook` +
   references(镜像 job-coaching-playbook),而非保留两个平行 skill。**建议合并**(但若 §7.1 选保留 fire-and-forget
   enrich,则 `company-enrich` 暂并存)。
8. **workbench 工具 `instructions()` 是否改 role-neutral**:对齐 matching(返回 `""`,采集流程移到 signal-scout
   skill),让情报 coach 不吃采集噪音。**建议:P0 先留 `WORKBENCH_WORKFLOW`(低风险),对齐留作后续**。见 §2b。

---

## 8. 不做 / 非目标

- 不引入 BUA / 浏览器工具。无源字段不出现"AI 公网补齐"。
- 不造新账本框架:复用 `sectionStatus`。
- 不动 signal-scout / 雷达后台扫描(浏览层照旧)。
- **不加域专属流式路由**:复用共享 `/tasks/:id/messages` + `rehydrateScenario`。
- 私域深挖不再作为独立用户概念/按钮;读招聘站是情报官一个阶段。
- 不做无人值守:主观/无源要人拍板。

---

## 9. 验证 & 回滚

- Phase A 后可先 `POST /companies/:id/intel` 拿 taskId,再用现有 `/tasks/:id/messages`
  手测跑一轮(rehydrate 生效即证明骨架通)。
- **回滚点**:`companyIntelScenario` 是 `rehydrateScenario` 里新增一个 case,可随时移除;旧 fire-and-forget
  `enrichScenario` 在验证前保留 → 随时退回。无新流式路由,不碰 `/tasks`。
- **不变红线**:拿不到就标待补,绝不编造。

---

## 10. 建议落地顺序

1. Phase A(scenario + `rehydrateScenario` case + 薄框架 + `company-snapshot` + `openIntel` + `/companies/:id/intel` +
   `intel_task_id` 列)→ curl 打通一轮。
2. Phase B(`company-intel-playbook` + references)→ 验证 view_skill 渐进加载 + 不重复/不覆盖。
3. Phase D(卡片)+ Phase C(360「信息」tab 镜像 coach-conversation)。
4. Phase E(退役 deep_enrich / draft)。
5. §7 决策逐项落。

```

```
