# 工作台 BD 分析数据 —— 数据结构设计 & 获取难度分析

> 范围:workbench(招聘 BD
> / 商机雷达)侧的"分析类"数据 —— 组织架构、HR 画像、人才流动、同类职位、交付力、BD 话术。目标:先把**数据结构**和**获取难度**理清楚,再决定建表顺序。
>
> 设计原则沿用项目约定:**结构化分表、不用大 JSON**(仅 agent 产出的不透明分析载荷例外,如
> `job_match.data`);每个多源、时效性强的表带**溯源三件套**(`source` / `confidence` / `fetched_at`)。

---

## 0. 一句话结论

数据分两类:**能从自有数据派生的(建轻表/纯查询即可)** vs
**必须靠 agent 富化 + 外部源/人工的(难,分期做)**。其中我们最独特的私域源是**自有人才库的简历反推**(`candidate_experience.company_id`
边)——它同时喂养 "人才流动""组织情报""面试情报",是 BD 差异化的护城河,成本随人才库增长自然摊薄。

---

## 1. 数据来源清单与难度分级

| 代号 | 来源                         | 内容                                     | 难度            | 说明                                                  |
| ---- | ---------------------------- | ---------------------------------------- | --------------- | ----------------------------------------------------- |
| S1   | 工商公开(天眼查/企查查/官网) | 法人、注册资本、经营范围、股票代码…      | 🟢 易           | **已导入**(company_registration)                      |
| S2   | 招聘平台(BOSS/猎聘)          | 职位、薪资、经验、JD、福利               | 🟡 中           | **已导入 10 条**;持续抓取有反爬/ToS 风险              |
| S3   | 职业社交(脉脉/LinkedIn)      | 人、职级、组织、流动                     | 🔴 难           | 需登录 + 反爬,靠**桌面 chrome-devtools MCP**;合规敏感 |
| S4   | 自有人才库 · 简历反推        | 汇报关系、团队规模、面试情报、任职经历边 | 🟢 低成本高价值 | 结构已就位(`candidate_experience`),缺**池深度**       |
| S5   | 顾问人工录入                 | HR 口味/红线、决策链、关系强度           | 🟠 人工         | 不可自动化,但最准                                     |
| S6   | Agent 推断/生成              | 交付力评语、BD 话术、匹配                | 🟡 计算         | 依赖上面几类作为输入                                  |

**难度评分口径**:🟢 现在就能拿到/派生 · 🟡 需抓取或计算,机制清晰 · 🔴 需私域/反爬/关系,或不可靠。

---

## 2. 各数据对象:结构设计 + 来源 + 难度

### 2.1 同类职位(sibling jobs)—— 🟢 纯派生,现在可做

- **含义**:同公司其它在招岗位,或同 `func`/`department` 的岗位。
- **结构**:**不建表**。查询 `job_posting`:`WHERE company_id = :co AND id <> :self`,或按 `func` 匹配。
- **来源 / 难度**:S2(已有)。🟢 立即可用(如汇川两个岗位互为同类)。

### 2.2 交付力 · 人才池部分(pool size / 密度 / 薪资竞争力)—— 🟡 派生,依赖池深度

- **含义**:该岗位在我们库里有多少可交付候选人、密度、薪资是否有竞争力。
- **结构**:
  ```
  job_deliverability            (1:1 with job_posting)
    job_id            uuid pk fk → job_posting(cascade)
    pool_size         int         -- 命中该岗位方向的候选人数(派生快照)
    score             int null    -- 综合交付分 0-100(S6 agent 或加权)
    label             varchar null-- 一句话结论
    updated_at        timestamptz
  job_deliverability_bar        (1:N)  -- 各维度评分条,归一化不塞 jsonb
    id                uuid pk
    job_id            uuid fk → job_posting(cascade)
    ordinal           int
    label             varchar     -- 人才池密度 / 薪资竞争力 / 决策链长度 / 历史成功率
    note              varchar     -- "214 人在池" / "高于市场 15%"
    value             int         -- 0-100
  ```
- **来源 / 难度**:
  - `pool_size` / 人才池密度 / 薪资竞争力 → 查候选人库(`candidate` + `candidate_skill` +
    `expected_salary`)。🟡 机制简单,缺池深度。
  - 决策链长度 / 历史成功率 → 需 §2.3 组织架构 + `company.engagements` 历史。🔴。
  - `score` / `label` → S6 agent 加权。

### 2.3 组织架构(org structure)—— 🔴 难(内部信息)

- **含义**:公司部门树、团队规模、汇报线、关键人物。
- **结构**(归一化,替代现 `CompanyDossier` 里的 org jsonb):
  ```
  company_department
    id            uuid pk
    company_id    uuid fk → company(cascade)
    parent_id     uuid null        -- 自引用,部门层级
    name          varchar
    headcount     int null
    note          text null
    source        varchar          -- 溯源
    confidence    varchar          -- high|medium|low
    fetched_at    timestamptz
  company_person                   -- 归一化现 company.keyPeople
    id                uuid pk
    company_id        uuid fk → company(cascade)
    department_id     uuid null fk → company_department
    reports_to_id     uuid null    -- 自引用,汇报线
    name              varchar
    title             varchar
    seniority         varchar null -- 职级
    is_decision_maker boolean default false
    external_ids      jsonb null   -- {maimai, linkedin} 小字典(标识符,非分析数据)
    source / confidence / fetched_at
  ```
- **来源 / 难度**:
  - S3 脉脉/LinkedIn(人 + 职级 + 部门):🔴 反爬 + 需登录,靠桌面 MCP;合规敏感。
  - **S4 简历反推**:候选人经历里的 `reports_to` / `team_size` / `interview_intel`
    本就是"内部视角",聚合同司多份简历即可还原**部分**组织与团队规模 —— 🟢 低成本(数据结构已在
    `candidate_experience`),缺池深度。
  - 完整、准确的组织架构 → 现实里拿不全,以"多源拼图 + 置信度"呈现,而非追求完整。

### 2.4 HR 画像 / 招聘决策人(hiring manager)—— 🔴 难(私域 + 关系)

- **含义**:某岗位的招聘决策人是谁 + 其画像(风格、看重点、红线)。
- **结构**:
  ```
  job_posting.hiring_manager_id  uuid null fk → company_person   -- 岗位↔决策人关联
  person_note                    (1:N, 画像随时间/多源追加)
    id            uuid pk
    person_id     uuid fk → company_person(cascade)
    kind          varchar   -- style(风格) | value(看重) | redline(红线) | other
    text          text
    source        varchar   -- S4 面试情报 / S5 顾问 / S6 推断
    confidence    varchar
    created_at    timestamptz
  ```
  (画像=`company_person` 基本信息 + 其 `person_note` 集合;不塞大 JSON。)
- **来源 / 难度**:
  - 决策人身份 → S3/S5,🔴。
  - 口味 / 红线 → **S4 面试情报**(候选人回来讲"面了谁、几轮、看重什么" → `candidate_experience.interview_intel`)+
    **S5 顾问人工** 最准。🔴/🟠。
  - 结论:HR 画像本质是**关系型私域数据**,自动化上限低,靠"简历反推 + 顾问沉淀"逐步积累。

### 2.5 人才流动(talent flows)—— 🟡 派生,依赖池深度

- **含义**:公司间人才流入/流出(如"从 A 流向本公司 12 人")。
- **结构**:**P0 不建表**,直接聚合:
  ```sql
  -- 本公司候选人此前/之后待过的其它公司
  SELECT other.company_id, COUNT(DISTINCT other.candidate_id) AS cnt
  FROM candidate_experience cur
  JOIN candidate_experience other ON other.candidate_id = cur.candidate_id
  WHERE cur.company_id = :companyId AND other.company_id <> :companyId
  GROUP BY other.company_id ORDER BY cnt DESC;
  ```
  池很大后再加**物化缓存**(可选):
  ```
  company_talent_flow  (companyId, peer_company_id, direction[in|out], cnt, updated_at)
  ```
- **来源 / 难度**:S4 自有库。🟡 机制 trivial,唯一前置是 **`candidate_experience.company_id`
  真正软链到已跟踪公司**(简历反推打标)+ 池有量。对应类型 `JobTalentFlow`。

### 2.6 BD 话术 / manager-fit(pitch)—— 🟡 Agent 生成

- **含义**:顾问可直接转发的一句话卖点 + 候选人与 HR 口味的匹配。
- **结构**:**沿用 `job_match.data`(不新建表)** —— 这是 agent 产出的不透明分析载荷,`JobMatch.pitch` /
  `JobMatch.managerFit` 已在其中(符合"仅 agent 载荷用 blob"的例外)。
- **来源 / 难度**:S6,复用已有 `match(candidate, job)` 引擎的 BD 视角。🟡 需触发 agent 运行,输入 = 公司 dossier + §2.4
  HR 画像 + §2.2 交付力 + 候选人。

---

## 3. 贯穿性设计

- **溯源三件套**:凡多源/时效数据的表(company_department / company_person / person_note / job_deliverability\*),统一加
  `source` / `confidence`(high|medium|low)/ `fetched_at`。复用现有 `Provenance` 语义。前端按置信度弱化展示"未核实"。
- **新鲜度**:BD 数据会过期。`fetched_at` + 页面显示"X 天前更新",过期触发 re-enrich。
- **归一化 vs
  blob 边界**:结构化领域数据一律分表(本文所有新表);仅 agent 一次性产出、整读不检索的分析结论(job_match、company_dossier)保留 jsonb
  —— 与 `candidate` / `company` 的处理一致。

---

## 4. 落地分期(按获取难度)

| 阶段                    | 内容                                          | 依赖                                                      | 建表                                          |
| ----------------------- | --------------------------------------------- | --------------------------------------------------------- | --------------------------------------------- |
| **P0 现在**             | 同类职位;交付力 pool_size / 薪资竞争力        | 已有 job_posting + 候选人库查询                           | 无(纯查询)或 `job_deliverability(_bar)`       |
| **P1 随池增长**         | 人才流动;交付力人才池密度                     | `candidate_experience.company_id` 打标 + 池深度           | 可选 `company_talent_flow` 缓存               |
| **P2 公司富化(公开源)** | 组织架构(部分)、keyPeople、HR 基础画像        | 公司富化 agent(公开网)                                    | `company_department` / `company_person`       |
| **P3 私域 + 人工**      | HR 深度画像/红线、决策链、历史成功率、BD 话术 | 桌面 MCP(脉脉)+ 简历反推面试情报 + 顾问录入 + match agent | `person_note`;`job_posting.hiring_manager_id` |

> 建议先落 **P0 的 `job_deliverability(_bar)`** 和把 §2.5 人才流动做成"随池自动出现"的查询; `company_person` /
> `company_department` 在跑公司富化前先建空表 + 溯源列,让富化 agent 有落点。

---

## 5. 待产品决策

1. **组织架构不追求完整** —— 是否接受"多源拼图 + 置信度"的残缺组织图?(现实拿不全。)
2. **脉脉/LinkedIn 抓取合规** —— S3 是否走桌面 MCP + 用户自有登录?ToS/隐私边界谁担?
3. **HR 画像以人工为主** —— 是否把顾问录入(S5)作为一等入口,而非等 agent?
4. **交付力评分口径** —— pool_size 的"命中"如何定义(仅 func?还是 func + 硬技能 + 薪资带)?
5. **人才流动的公司匹配** —— 简历里未跟踪的公司是否也建"影子公司"以连边,还是只连已跟踪公司?

---

## 附:现有可复用资产

- `candidate_experience`(period/company/**company_id**/title/department/team_size/reports_to/**interview_intel**/…)
  —— 简历反推的组织 & 面试情报源(S4)。
- `company_registration` / `company_benefit` / `company_value` —— 工商信息(S1,已建)。
- `job_posting`(含 experience/salary/requirements)—— 岗位事实(S2,已建)。
- `job_match.data`(dimensions/requirementHits/gaps/**managerFit**/**pitch**/interview/careerPath)—— agent 分析载荷。
- `company_dossier`(org/hiring/reputation 段)+ `company.engagements` / `keyPeople` —— 富化产出(待归一化到 §2.3/2.4)。
- `Opportunity`(signalStrength/freshness/fit/estimatedFee/stage)—— 商机评分(已建)。
