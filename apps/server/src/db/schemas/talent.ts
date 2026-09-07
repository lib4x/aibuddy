import { relations } from "drizzle-orm";
import {
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from "drizzle-orm/pg-core";

import { user } from "./user";
import { company, signal } from "./workbench";

// ============================================================================
// Talent / matching side of the recruiting domain — the dual of workbench.ts.
// Candidate (talent pool, incl. self-owned resumes), JobPosting (the shared
// spine), and JobMatch (candidate × job analysis). Types live in
// @aibuddy/common types/talent.ts.
//
// 存储策略 / Storage strategy — 候选人是核心可检索数据，故规范化而非大 blob：
//   · 身份 + 可筛选标量 + "只整读不检索"的散文/扁平数组(highlights/certs/langs/
//     attachments/culturePreferences/risks/similar/薪资) → 主表 `candidate` 列;
//     其中 tags/certifications/languages 是检索分面 → jsonb + GIN 索引(@> 包含查询)。
//   · 需要检索 + 分段维护的集合 → 子表:
//       candidate_skill(按技能/熟练度搜) · candidate_experience(按前雇主 company_id
//       搜,简历反推的边) · candidate_education(按学校搜) · candidate_touch /
//       candidate_activity_signal(随时间追加的时间线)。
//   列表/检索只读主表 → CandidateSummary;详情 join 子表装配 → Candidate。
//   (设计依据见记忆 candidate-normalize-not-blob;大 blob 只用于 jobMatch/dossier。)
// ============================================================================

export const candidate = pgTable(
  "candidate",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** 归属用户:设置 ⇒ 这是该用户自己的档案(求职视角锚点);null ⇒ 人才库候选人。 */
    ownerUserId: text("owner_user_id").references(() => user.id, { onDelete: "set null" }),

    // ── 身份 / 可筛选 Identity ──
    /** 姓名 */
    name: varchar("name", { length: 255 }).notNull(),
    /** 当前头衔 / 一句话职业身份 */
    headline: varchar("headline", { length: 255 }).notNull().default(""),
    /** 当前雇主名称 */
    currentCompany: varchar("current_company", { length: 255 }).notNull().default(""),
    /** 软链到已跟踪公司(简历反推),按设计不建外键。 */
    currentCompanyId: uuid("current_company_id"),
    /** 性别 male|female(可空) */
    gender: varchar("gender", { length: 16 }),
    /** 年龄(简历记录值,可空) */
    age: integer("age"),
    /** 城市(可筛选,建索引) */
    city: varchar("city", { length: 120 }).notNull().default(""),
    /** 总年限 */
    years: integer("years").notNull().default(0),
    /** 职能 / 方向,如「AI 基础设施」(可筛选,建索引) */
    func: varchar("func", { length: 120 }).notNull().default(""),
    /** 行业,如「AI Agent」 */
    industry: varchar("industry", { length: 120 }).notNull().default(""),
    /** 联系方式 —— 电话 */
    phone: varchar("phone", { length: 64 }),
    /** 联系方式 —— 邮箱 */
    email: varchar("email", { length: 255 }),
    /** 联系方式 —— 微信号 */
    wechat: varchar("wechat", { length: 128 }),

    /** 一段式简历摘要 */
    summary: text("summary").notNull().default(""),
    /** AI 生成的一句话人才画像(整读,不检索);由富化 / 抽取阶段写入,null = 尚未生成 */
    aiPortrait: text("ai_portrait"),

    // ── 只整读的散文 / 分面(jsonb 主表列) Read-whole prose & facets ──
    /** 技能是否为推断(非深访授权) */
    skillsInferred: boolean("skills_inferred").notNull().default(false),
    /** string[] — 亮点 / 代表成就 */
    highlights: jsonb("highlights").notNull().default([]),
    /** string[] — 证书;检索分面(GIN) */
    certifications: jsonb("certifications").notNull().default([]),
    /** string[] — 语言;检索分面(GIN) */
    languages: jsonb("languages").notNull().default([]),
    /** string[] — 附件 / 链接引用 */
    attachments: jsonb("attachments").notNull().default([]),
    /** CulturePreference[] — 候选人的文化偏好(只整读) */
    culturePreferences: jsonb("culture_preferences").notNull().default([]),
    /** string[] — 风险 / 注意项 */
    risks: jsonb("risks").notNull().default([]),
    /** string[] — 相似候选人 id */
    similar: jsonb("similar").notNull().default([]),
    /** string[] — 标签;检索分面(GIN) */
    tags: jsonb("tags").notNull().default([]),

    // ── 简历 showcase(只整读的展示块)Résumé showcase (read-whole) ──
    /** CandidateLink[] — 联系方式 / 社交 / 作品链接(GitHub / 主页) */
    links: jsonb("links").notNull().default([]),
    /** LabeledText[] — 能力定位:核心优势 / 能解决的问题 */
    positioning: jsonb("positioning").notNull().default([]),
    /** EngineeringPractice[] — AI-Native 研发实践 */
    practices: jsonb("practices").notNull().default([]),
    /** string[] — 兴趣 */
    interests: jsonb("interests").notNull().default([]),

    // ── 偏好 / 市场定位 Preferences & market position ──
    /** SalaryRange | null — 当前总包 */
    currentComp: jsonb("current_comp"),
    /** SalaryRange | null — 期望薪资 */
    expectedSalary: jsonb("expected_salary"),
    /** 期望相对同侪的自评分位 0-100 */
    expectationPct: integer("expectation_pct"),
    /** 候选人所处市场分位 0-100 */
    marketPct: integer("market_pct"),
    /** 流动意向 high|medium|low */
    intent: varchar("intent", { length: 16 }).notNull().default("medium"),
    /** 意向备注 */
    intentNote: text("intent_note"),
    /** 求职状态自由文本,如「在职 · 积极看机会」 */
    jobSearchStatus: varchar("job_search_status", { length: 120 }),

    // ── 来源 / 生命周期 Provenance & lifecycle ──
    /** 来源 self|pool|signal|imported */
    source: varchar("source", { length: 16 }).notNull().default("pool"),
    /** 来源备注 */
    sourceNote: text("source_note"),
    /** 档案深度 shallow|enriching|ready */
    status: varchar("status", { length: 16 }).notNull().default("shallow"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    // 自有档案按 owner 唯一,每次求职视角加载都命中。
    uniqueIndex("candidate_owner_user_id_idx").on(t.ownerUserId),
    index("candidate_func_idx").on(t.func),
    index("candidate_city_idx").on(t.city),
    // 分面检索:jsonb 包含查询(tags @> '["Rust"]' 等)走 GIN。
    index("candidate_tags_gin").using("gin", t.tags),
    index("candidate_certifications_gin").using("gin", t.certifications),
    index("candidate_languages_gin").using("gin", t.languages),
  ],
);

// ── 子表:工作经历(可按 company_id 检索 = 简历反推的边;可分段维护) ──
export const candidateExperience = pgTable(
  "candidate_experience",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** 所属候选人 */
    candidateId: uuid("candidate_id")
      .notNull()
      .references(() => candidate.id, { onDelete: "cascade" }),
    /** 展示顺序(简历经历有序) */
    ordinal: integer("ordinal").notNull().default(0),
    /** 任职区间,如「2022.06 - 至今」 */
    period: varchar("period", { length: 120 }).notNull().default(""),
    /** 雇主名称 */
    company: varchar("company", { length: 255 }).notNull().default(""),
    /** 软链到已跟踪公司 = 简历反推插旗(可检索,按设计不建外键) */
    companyId: uuid("company_id"),
    /** 职位 */
    title: varchar("title", { length: 255 }).notNull().default(""),
    /** 部门 */
    department: varchar("department", { length: 120 }),
    /** 团队规模,如「14 人」 */
    teamSize: varchar("team_size", { length: 120 }),
    /** 汇报对象,如「CTO」 */
    reportsTo: varchar("reports_to", { length: 255 }),
    /** 当时薪酬(按记录,勿臆测) */
    compensation: varchar("compensation", { length: 255 }),
    /** 离职 / 考虑离职原因 */
    leaveReason: text("leave_reason"),
    /** 浅档一句话小结 */
    summary: text("summary"),
    /** string[] — 技术 / 方法栈(条目内整读) */
    stack: jsonb("stack").notNull().default([]),
    /** string[] — 工作内容 / 职责(条目内整读) */
    projects: jsonb("projects").notNull().default([]),
    /** string[] — 工作业绩 / 量化成果(条目内整读) */
    achievements: jsonb("achievements").notNull().default([]),
    /** { rounds, days, note } | null — 一手面试情报(条目内整读) */
    interviewIntel: jsonb("interview_intel"),
  },
  (t) => [
    index("candidate_experience_candidate_id_idx").on(t.candidateId),
    // 「待过公司 X 的候选人」检索 + 简历反推公司 360。
    index("candidate_experience_company_id_idx").on(t.companyId),
  ],
);

// ── 子表:教育经历(可按 school 检索) ──
export const candidateEducation = pgTable(
  "candidate_education",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** 所属候选人 */
    candidateId: uuid("candidate_id")
      .notNull()
      .references(() => candidate.id, { onDelete: "cascade" }),
    /** 展示顺序 */
    ordinal: integer("ordinal").notNull().default(0),
    /** 学校 */
    school: varchar("school", { length: 255 }).notNull().default(""),
    /** 学位 */
    degree: varchar("degree", { length: 120 }).notNull().default(""),
    /** 毕业年份,如「2015」 */
    year: varchar("year", { length: 32 }).notNull().default(""),
  },
  (t) => [
    index("candidate_education_candidate_id_idx").on(t.candidateId),
    index("candidate_education_school_idx").on(t.school),
  ],
);

// ── 子表:技能(可按 name / level 检索;可分段维护——agent 单独重评) ──
export const candidateSkill = pgTable(
  "candidate_skill",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** 所属候选人 */
    candidateId: uuid("candidate_id")
      .notNull()
      .references(() => candidate.id, { onDelete: "cascade" }),
    /** 展示顺序 */
    ordinal: integer("ordinal").notNull().default(0),
    /** 技能名(可检索) */
    name: varchar("name", { length: 120 }).notNull().default(""),
    /** 熟练度 0-100(可按阈值检索) */
    level: integer("level").notNull().default(0),
  },
  (t) => [index("candidate_skill_candidate_id_idx").on(t.candidateId), index("candidate_skill_name_idx").on(t.name)],
);

// ── 子表:BD 触达历史(随时间追加的时间线) ──
export const candidateTouch = pgTable(
  "candidate_touch",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** 所属候选人 */
    candidateId: uuid("candidate_id")
      .notNull()
      .references(() => candidate.id, { onDelete: "cascade" }),
    /** 展示顺序 */
    ordinal: integer("ordinal").notNull().default(0),
    /** 日期(按记录的字符串) */
    date: varchar("date", { length: 32 }).notNull().default(""),
    /** 顾问 */
    consultant: varchar("consultant", { length: 255 }).notNull().default(""),
    /** 触达内容 */
    summary: text("summary").notNull().default(""),
    /** 结果,如「正向」「中止」 */
    outcome: varchar("outcome", { length: 120 }).notNull().default(""),
  },
  (t) => [index("candidate_touch_candidate_id_idx").on(t.candidateId)],
);

// ── 子表:求职活跃信号(随时间追加的时间线) ──
export const candidateActivitySignal = pgTable(
  "candidate_activity_signal",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** 所属候选人 */
    candidateId: uuid("candidate_id")
      .notNull()
      .references(() => candidate.id, { onDelete: "cascade" }),
    /** 展示顺序 */
    ordinal: integer("ordinal").notNull().default(0),
    /** 观察到的时间,如「08-02」 */
    occurredAt: varchar("occurred_at", { length: 32 }).notNull().default(""),
    /** 信号内容 */
    detail: text("detail").notNull().default(""),
    /** 强度,如「强」「中」「弱」 */
    strength: varchar("strength", { length: 32 }).notNull().default(""),
  },
  (t) => [index("candidate_activity_signal_candidate_id_idx").on(t.candidateId)],
);

// ── 子表:核心项目(与工作经历并列的展示实体;重、可重复、可分段维护 → 独立子表,详情才装配) ──
export const candidateProject = pgTable(
  "candidate_project",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** 所属候选人 */
    candidateId: uuid("candidate_id")
      .notNull()
      .references(() => candidate.id, { onDelete: "cascade" }),
    /** 展示顺序 */
    ordinal: integer("ordinal").notNull().default(0),
    /** 项目名称 */
    name: varchar("name", { length: 255 }).notNull().default(""),
    /** 项目链接 */
    url: varchar("url", { length: 1000 }),
    /** 承担角色,如「独立 AI Builder」 */
    role: varchar("role", { length: 255 }),
    /** 时间区间,如「2023.06 – 至今」 */
    period: varchar("period", { length: 120 }).notNull().default(""),
    /** 一段式介绍 */
    intro: text("intro").notNull().default(""),
    /** LabeledText[] — 事实要点(工作场景 / Agent 能力 / 运行形态,条目内整读) */
    facts: jsonb("facts").notNull().default([]),
    /** TitledText[] — 项目亮点(标题 + 正文,条目内整读) */
    highlights: jsonb("highlights").notNull().default([]),
    /** string[] — 项目业绩 / 量化成果(条目内整读) */
    achievements: jsonb("achievements").notNull().default([]),
    /** string[] — 技术 / 方法栈(条目内整读) */
    stack: jsonb("stack").notNull().default([]),
  },
  (t) => [index("candidate_project_candidate_id_idx").on(t.candidateId)],
);

export const jobPosting = pgTable(
  "job_posting",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** 所属公司 */
    companyId: uuid("company_id")
      .notNull()
      .references(() => company.id, { onDelete: "cascade" }),
    /** 职位名称 */
    title: varchar("title", { length: 500 }).notNull(),
    /** 部门 / 职能 */
    department: varchar("department", { length: 120 }).notNull().default(""),
    /** 城市 */
    city: varchar("city", { length: 120 }).notNull().default(""),
    /** 区县 */
    district: varchar("district", { length: 120 }),
    /** SalaryRange | null — 薪资区间 */
    salary: jsonb("salary"),
    /** 用工类型 full_time|part_time|contract|internship */
    employmentType: varchar("employment_type", { length: 16 }),
    /** 级别提示,如「P7」「总监」 */
    seniority: varchar("seniority", { length: 60 }),
    /** 招聘经验年限,如「3-5年」「10年以上」 */
    experience: varchar("experience", { length: 60 }),
    /** 开放 headcount */
    openings: integer("openings").notNull().default(1),

    /** JD 正文 */
    description: text("description").notNull().default(""),
    /** string[] — 职责 */
    responsibilities: jsonb("responsibilities").notNull().default([]),
    /** string[] — 要求 */
    requirements: jsonb("requirements").notNull().default([]),
    /** string[] — 福利 */
    benefits: jsonb("benefits").notNull().default([]),

    /** 触发该职位的信号(信号驱动时) */
    signalId: uuid("signal_id").references(() => signal.id, { onDelete: "set null" }),
    /** 冗余信号类型,免加载信号即可展示 / 筛选 */
    signalType: varchar("signal_type", { length: 16 }),
    /** 为何浮现——信号溯源叙述 */
    trace: text("trace"),
    /** 抓取来源,如「企业官网」 */
    source: varchar("source", { length: 255 }).notNull().default(""),
    /** 来源链接 */
    sourceUrl: varchar("source_url", { length: 1000 }),
    /** 抓取时间(新鲜度由此推算) */
    discoveredAt: timestamp("discovered_at", { withTimezone: true }).defaultNow().notNull(),

    /** 状态 pending|needs_review|confirmed */
    status: varchar("status", { length: 16 }).notNull().default("pending"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    index("job_posting_company_id_idx").on(t.companyId),
    index("job_posting_discovered_at_idx").on(t.discoveredAt),
  ],
);

// Candidate × job analysis. Keyed by the (candidateId, jobId) pair; score / status
// / confidence / verdict are queryable columns, the rich analysis is one jsonb blob.
export const jobMatch = pgTable(
  "job_match",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** 候选人 */
    candidateId: uuid("candidate_id")
      .notNull()
      .references(() => candidate.id, { onDelete: "cascade" }),
    /** 职位 */
    jobId: uuid("job_id")
      .notNull()
      .references(() => jobPosting.id, { onDelete: "cascade" }),
    /** 状态 pending|matching|ready */
    status: varchar("status", { length: 16 }).notNull().default("pending"),
    /** 总分 0-100 */
    score: integer("score").notNull().default(0),
    /** 置信度 */
    confidence: varchar("confidence", { length: 16 }).notNull().default("low"),
    /** 一句话结论 */
    verdict: text("verdict").notNull().default(""),
    /** JobMatch minus the columns above + ids/timestamps: dimensions / requirementHits /
     *  strengths / gaps / compensationFit / interview / careerPath / managerFit / pitch / provenance /
     *  coachPhase / resumeSuggestions / interviewSession / interviewSessionReport. */
    data: jsonb("data").notNull().default({}),
    /** Career job-coach: the coaching task backing this match — reverse-looked-up to rebuild the
     *  job_coach scenario per turn. Null = never coached. (coachPhase / suggestions / report ride `data`.) */
    coachTaskId: uuid("coach_task_id"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex("job_match_pair_idx").on(t.candidateId, t.jobId),
    index("job_match_job_id_idx").on(t.jobId),
    index("job_match_candidate_id_idx").on(t.candidateId),
    index("job_match_coach_task_idx").on(t.coachTaskId),
  ],
);

// ============================================================================
// Relations
// ============================================================================

export const candidateRelations = relations(candidate, ({ many }) => ({
  experience: many(candidateExperience),
  education: many(candidateEducation),
  skills: many(candidateSkill),
  projects: many(candidateProject),
  touches: many(candidateTouch),
  activitySignals: many(candidateActivitySignal),
  matches: many(jobMatch),
}));

export const candidateExperienceRelations = relations(candidateExperience, ({ one }) => ({
  candidate: one(candidate, { fields: [candidateExperience.candidateId], references: [candidate.id] }),
}));

export const candidateEducationRelations = relations(candidateEducation, ({ one }) => ({
  candidate: one(candidate, { fields: [candidateEducation.candidateId], references: [candidate.id] }),
}));

export const candidateSkillRelations = relations(candidateSkill, ({ one }) => ({
  candidate: one(candidate, { fields: [candidateSkill.candidateId], references: [candidate.id] }),
}));

export const candidateTouchRelations = relations(candidateTouch, ({ one }) => ({
  candidate: one(candidate, { fields: [candidateTouch.candidateId], references: [candidate.id] }),
}));

export const candidateActivitySignalRelations = relations(candidateActivitySignal, ({ one }) => ({
  candidate: one(candidate, { fields: [candidateActivitySignal.candidateId], references: [candidate.id] }),
}));

export const candidateProjectRelations = relations(candidateProject, ({ one }) => ({
  candidate: one(candidate, { fields: [candidateProject.candidateId], references: [candidate.id] }),
}));

export const jobPostingRelations = relations(jobPosting, ({ one, many }) => ({
  company: one(company, { fields: [jobPosting.companyId], references: [company.id] }),
  signal: one(signal, { fields: [jobPosting.signalId], references: [signal.id] }),
  matches: many(jobMatch),
}));

export const jobMatchRelations = relations(jobMatch, ({ one }) => ({
  candidate: one(candidate, { fields: [jobMatch.candidateId], references: [candidate.id] }),
  job: one(jobPosting, { fields: [jobMatch.jobId], references: [jobPosting.id] }),
}));
