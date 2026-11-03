# 信息补全 —— 缺口(Gap)补齐机制设计

> 范围:**所有展示信息的空态/半空态**如何补齐 —— 公司 dossier、Tier-A 身份、候选人档案、职位 JD。目标:把今天单薄的"需人工补齐"死标签,升级为一个统一的**缺口补齐**机制,让每个空位都能回答三个问题:
> **补什么 / 人怎么补 / AI 怎么补**。这才对得起产品的"AI 优先"定位。
>
> 设计原则沿用项目约定:**最小可复用机制,不造大框架**;复用既有零件(`DataStatus` 生命周期、 `Provenance` 溯源、enrich
> agent 机器),只补真正缺失的两块 —— **AI 入口下沉** + **人工写入通路**。

---

## 0. 一句话结论

空态不是"缺人工输入",而是一个**缺口(Gap)**;每个缺口都应同时提供**AI 补齐**与**人工补齐**两条对称通路, 外加一条 AI-native 的中间路
**AI 起草 + 人确认**。补齐能力**因源而异**(`fillableBy`)—— 有公开源的 AI 直接填, 无源的只给人工/桌面浏览器,不假装 AI 万能。落地上我们只缺两块:**把已有的 AI 富化 scope 到单个缺口**, 以及**给客户端开一条写入通路**(今天 dossier 对客户端只读,人工补齐根本无处可写)。

---

## 1. 现状与问题

| 现象                 | 代码位置                        | 问题                                                                                               |
| -------------------- | ------------------------------- | -------------------------------------------------------------------------------------------------- |
| "需人工补齐"是死标签 | `NeedInput`(company/shared.tsx) | 只说"空",不说补什么、点了没反应、无表单                                                            |
| 状态横幅只读         | `SectionState`                  | 只显示 enriching/exhausted/confirmed;唯一触发是页头一个粗粒度"深化档案"按钮(整份 dossier)          |
| 人工无法写           | ——                              | 客户端对 dossier **只读**,仅 agent 能经 `save_dossier_section`/`upsert_company`/`save_research` 写 |
| 粒度错配             | `DataStatus` 挂在 section 级    | 缺口其实在 field 级(招聘节奏空 ≠ 整个 hiring section 空)                                           |

**但底层已有一半零件**,不用从零造:

- `DataStatus`:`pending → enriching → public_exhausted → needs_review → confirmed` —— 天然的补齐状态机。
- `Provenance` / `Sourced<T>`(`source`/`confidence`/`evidence`/`fetchedAt`)—— 天然能记"**谁填的**"。
- **AI 补齐机器已存在**:`enrichCompany`(公网 pass)/`deepEnrichCompany`(定向 careers 站 pass),经 `runScope`
  锁定公司, 写回走 workbench 工具。**只是只挂在页头,没有下沉到每个缺口。**

---

## 2. 核心抽象:缺口 Gap

每个今天渲染 `NeedInput` 的位置 = 一个 **Gap**,由描述符定义(建议置于 `@aibuddy/common`):

```ts
/** 一个可补齐的数据缺口 —— 展示层的空位 + 它该怎么被填。 */
export interface GapDescriptor {
  /** 写到哪:实体 + 具体位置。 */
  target:
    | { entity: "company"; id: string; section: DossierSection; field?: string }
    | { entity: "company"; id: string; field: string } // Tier-A 身份字段
    | { entity: "candidate"; id: string; field: string }
    | { entity: "job"; id: string; field: string };
  /** 值的形态 —— 决定人工表单长什么样。 */
  shape: "text" | "richtext" | "list" | "money-bands" | "people" | "rhythm";
  /** 复用现有生命周期。 */
  status: DataStatus;
  /** 谁能填这个缺口 —— 直接决定按钮可见性(来自数据源难度 S1–S6)。 */
  fillableBy: FillAgent[];
  /** 已填时:谁填的、可信度。 */
  provenance?: Provenance;
}

export type FillAgent =
  | "public-ai" //   公网检索 AI(工商 S1 / 融资招聘 S2)
  | "careers-ai" //  公司自有招聘站 AI(S2 定向)
  | "browser-ai" //  桌面 chrome-devtools MCP(S3,登录墙后,合规敏感)
  | "resume-derive" //简历反推派生(S4,如人才流动)
  | "manual"; //     顾问人工录入(S5)
```

`fillableBy` 是**诚实点**:薪酬带宽 / 人员趋势 / 口碑无公开源 → 不出现"AI 公网补齐",只给 `manual`(或
`browser-ai`)。不能让 UI 假装 AI 什么都能填。

---

## 3. 三种补齐模式

| 模式                 | 用于                                              | 机制                                                                                      | provenance / status 结果                   |
| -------------------- | ------------------------------------------------- | ----------------------------------------------------------------------------------------- | ------------------------------------------ |
| **AI 补齐**          | 有公开源的硬事实(Tier-A 身份、招聘节奏、岗位停留) | 把 enrich 机器 **scope 到单个 gap**(`runScope` + `focus`),就地流式状态,写回走原 save 工具 | `source=agent` → `needs_review`            |
| **人工补齐**         | 无源 / 需一手情报(薪酬、内部口碑、决策链)         | 打开以 `gap.shape` 为字段的表单,提交走**新的客户端写入通路**                              | `source=manual` → `confirmed`              |
| **AI 起草 + 人确认** | 软/主观字段(insight 结论、pitch 开场白、culture)  | AI 先出草稿**预填进表单**,人改后确认                                                      | `source=agent`→改后 `manual` → `confirmed` |

第三种是"AI 优先"的正解:**AI 兜底草稿,人做最后一公里**。既不是纯人工苦力,也不是黑箱 AI 直接落库。

---

## 4. 补齐什么 —— 缺口清单

按展示面 × 可填性分层(源代号见 `bd-workbench-data-model.md` 的 S1–S6):

| 展示面             | 字段                             | 写入目标               | fillableBy                        | 默认模式       |
| ------------------ | -------------------------------- | ---------------------- | --------------------------------- | -------------- |
| dossier·insight    | 商机结论 / why / action          | `save_research`        | public-ai, manual                 | AI 起草+人确认 |
| dossier·pitch      | 开场白 / 吸引点 / 风险           | `save_research`        | public-ai, manual                 | AI 起草+人确认 |
| dossier·hiring     | 招聘节奏 / 岗位停留              | `save_dossier_section` | careers-ai, manual                | AI 补齐        |
| dossier·hiring     | **薪酬带宽 / 招聘渠道**          | `save_dossier_section` | manual, browser-ai                | 人工           |
| dossier·org        | 部门编制                         | `save_dossier_section` | careers-ai, manual                | AI 补齐        |
| dossier·org        | **人才流入/流出**                | (派生,只读)            | resume-derive                     | 自动(随池增长) |
| dossier·org        | 汇报链 / 决策链                  | `save_dossier_section` | resume-derive, manual, browser-ai | 人工/简历反推  |
| dossier·reputation | **口碑评分 / 风险**              | `save_dossier_section` | manual, browser-ai                | 人工           |
| 身份 Tier-A        | 信用代码 / 规模 / 成立年 / 域名  | `upsert_company`       | public-ai, manual                 | AI 补齐        |
| candidate          | 经历 / 技能 / 教育 / 薪资 / 风险 | 候选人写入通路         | public-ai(简历抽取), manual       | AI 抽取+人工   |
| job                | JD / 职责 / 要求 / 福利          | `upsertJob`            | careers-ai, manual                | AI 抓取+人工   |

**"人才流入/流出"是特例**:已可从 `candidate_experience`
边纯派生(见上一轮实现),既不需要 AI 也不需要人工 ——它的"补齐"就是**往人才库里加简历**。UI 上应显示"随人才库增长自动出现",而不是给一个 AI/人工按钮。

---

## 5. 组件与状态

**`<FillSlot gap={desc} />` 取代 `NeedInput`。** 状态机由"值是否存在 + `status` +
`provenance`"派生,无需新增每字段状态列:

```
empty      →  虚线框 + 按 fillableBy 渲染 1–2 个按钮(「AI 补齐」/「手动补齐」/「AI 起草」)
filling    →  spinner「AI 补齐中…」(复用 SectionState 的 enriching 视觉)
exhausted  →  「公网已尽,试桌面深挖或手动」(复用 public_exhausted 视觉)
filled     →  值 + provenance 小徽标(🤖 AI · 置信度 / 👤 已确认)+ 悬浮出「重填 / 编辑」
```

- **徽标粒度**:P0 先做 **section 级**
  provenance 徽标(该 section 由 AI 填还是人确认);per-field 溯源是 P1+ 的细化, 非必要不做(避免过度设计)。
- `filled` 的判定 = **值存在**(不新增字段);`status` 只驱动 filling/exhausted/confirmed 三个特殊态。

---

## 6. 写入通路

### 6.1 AI 侧 —— 把富化 scope 到单个缺口(扩现有,不新建)

现有 kickoff(`buildEnrichPrompt` / `buildDeepEnrichPrompt`)整份 dossier 跑。P0 加一个**焦点**:

- route 新增可选 `focus: { section?: DossierSection; field?: string }`;
- kickoff prompt 收窄为"只补 `focus` 指定的缺口,其余不动";
- `runScope` 仍锁 companyId;写回仍走 `save_dossier_section` / `upsert_company`(agent 无需改)。

好处:"AI 补齐 招聘节奏"只跑一个窄 pass,不重扫全公司,token 与时延都低。

### 6.2 人工侧 —— 补一条今天完全缺失的客户端写入通路

```
PATCH /api/workbench/companies/:id/dossier/:section     body = 该 section 的 partial 数据
  → workbenchService.saveDossierSectionManual(id, section, patch)
     · merge 进 company_dossier.data[section]
     · sectionStatus[section] = "confirmed"
     · provenance = { source: "manual", confidence: "high", fetchedAt: now }
```

- 复用 dossier repo 既有的 upsert 能力(与 agent 的 `save_dossier_section` 落同一处,只是 source=manual)。
- Tier-A 身份走已有 company PATCH;candidate / job 各自的写入通路 P2 再接。

---

## 7. 数据模型改动

**P0 尽量零 schema 改动**:filled/empty 靠值存在判定,status/provenance 沿用 section 级。只有当 P1 需要 per-field 溯源时,才在
`company_dossier.data[section]` 的值里内联 `Sourced<T>`(已有类型,jsonb 内即可,无需迁移)。

---

## 8. 分期

- **P0(先做,验证抽象)**:dossier 的**一个 section = hiring** 做成完整三模式闭环 + 补齐缺失的**人工写入通路** + `FillSlot`
  / `GapDescriptor` 落地。
- **P1**:推广到 dossier 其余 section(insight/pitch/org/reputation)+ Tier-A 身份;per-field 溯源徽标(按需)。
- **P2**:candidate / job 复用同一 `FillSlot` + 各自写入通路。

---

## 9. P0 落地清单(hiring section 闭环)

1. `@aibuddy/common`:`GapDescriptor` / `FillAgent` 类型 + dossier-section manual patch 的 zod schema。
2. 后端人工写入:`WorkbenchService.saveDossierSectionManual` + repo 落库(source=manual/confirmed)+
   `PATCH /companies/:id/dossier/:section` route。
3. 后端 AI 下沉:enrich route/service 加可选 `focus`,`buildEnrichPrompt` 收窄。
4. 客户端:`FillSlot` 组件 + `useSaveDossierSection` mutation + `useEnrichCompany` 传 focus; `hiring` tab 的薪酬/节奏卡把
   `NeedInput` 换成 `FillSlot`。
5. i18n:`fill.ai` / `fill.manual` / `fill.draft` / `fill.byAI` / `fill.byHuman` 等键(label 英文规则照旧)。

---

## 10. 开放问题 / 风险

- **`browser-ai`(桌面 chrome-devtools MCP)** 只在桌面端存在;Web 端该按钮应隐藏或降级为"仅桌面可用"提示。
- **AI 起草的落库时机**:草稿必须先进表单等人确认,**不能** agent 直接 confirmed,否则又变黑箱。
- **并发**:AI pass 在跑(enriching)时,人工补齐同一 section 应禁用或走 needs_review 合并,避免互相覆盖。
- **过度设计红线**:P0 不做 per-field 状态列、不做通用"任意实体任意字段"引擎;先把 hiring 一个 section 跑通再抽象。
