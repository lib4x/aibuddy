/**
 * Resume — chapter data for the book-style career timeline at /resume.
 *
 * Shape:
 *   ResumeChapter carries the timeline-level identity (company, accent,
 *   years). A chapter holds one or more ChapterSpreads, each of which
 *   renders as one book spread (left page + right page).
 *
 *   Most chapters have a single spread — their spread label is empty
 *   and the left page shows just the company identity. Long tenures
 *   that span distinct phases (e.g. 架构期 + AI 期 at 科锐国际) use
 *   multiple spreads so each phase gets its own full two-page spread
 *   without adding a second timeline dot.
 *
 *   The timeline (= which companies) and the book (= what happened at
 *   each company) are thus decoupled: one timeline dot can back
 *   multiple book spreads.
 */

export interface ChapterPhase {
  year: string;
  title: string;
  items: string[];
}

/**
 * One book spread within a chapter. `label` is shown as a phase
 * subtitle on the left page when the chapter has more than one
 * spread; single-spread chapters leave it empty.
 */
export interface ChapterSpread {
  id: string;
  label: string;
  role: string;
  period: string;
  duration: string;
  industry: string;
  keywords: string[];
  summary: string;
  /**
   * When present, the right page renders as a year-by-year timeline
   * instead of the default Responsibilities / Highlights / Stack
   * three-section layout.
   */
  phases?: ChapterPhase[];
  responsibilities: string[];
  highlights: string[];
  stack: string[];
}

export interface ResumeChapter {
  id: string;
  /** Chapter number shown as "NN / total" on the left page. */
  index: number;
  company: string;
  location: string;
  startYear: string;
  endYear: string;
  accent: string;
  /** At least 1; careerintl has 2 (架构期 + AI 期). */
  spreads: ChapterSpread[];
}

/**
 * Contact link shown on the cover's left page.
 * `kind` maps to a specific inline SVG icon in CoverLeftPage.
 */
export interface CoverContact {
  kind: "github" | "email" | "blog" | "linkedin" | "location";
  label: string;
  value: string;
  href: string;
}

/**
 * One cell in the left-page stats bar — "13 · 5 · 3" style. Lives
 * on the cover so HR get a poster-sized credential moment on first
 * glance instead of hunting for years in the tagline.
 */
export interface CoverStat {
  num: string;
  label: string;
}

/**
 * Numbered capability entry on the right page. Split into a punchy
 * English title + a Chinese tech-detail body so the page reads like
 * a feature-article sidebar (01/02/03) instead of a bullet list.
 */
export interface CoverStrength {
  title: string;
  body: string;
}

/**
 * Synthetic page at index 0 of the book — not a chapter, not in the
 * timeline. Renders personal identity (left) + professional self-pitch
 * (right). HR read-order: identity → positioning → contact →
 * personality chips on the left; then capability → growth → filter on
 * the right.
 */
export interface ResumeCoverPage {
  kind: "cover";
  pageId: string; // '__cover'
  /** Kept on the shape so the controller can key timeline dots off
   *  chapterId uniformly. Cover uses a sentinel ('__cover') that no
   *  timeline dot binds to, so no dot lights up on the cover. */
  chapterId: string;
  accent: string;
  name: string;
  role: string;
  location: string;
  pitch: string;
  avatarInitials: string;
  stats: CoverStat[];
  contact: CoverContact[];
  interests: string[];
  /** Rendered as a second mono-caps line under role/location on the
   *  left page. Single string so the author controls punctuation —
   *  format tends toward "学校 · 专业 · 学位" in Chinese context. */
  education: string;
  strengths: CoverStrength[];
  chasing: string;
  lookingFor: string;
}

/**
 * Flattened view of a single chapter book page (spread). Derived from
 * ResumeChapter[] at render time.
 */
export interface ResumeChapterPage {
  kind: "chapter";
  pageId: string; // unique across all pages; forms <template data-panel>
  chapterId: string; // which chapter this page belongs to
  chapterNum: number; // 1..N (company order, not page order)
  chapterTotal: number; // number of chapters (= timeline dot count)
  company: string;
  location: string;
  accent: string;
  startYear: string;
  endYear: string;
  spreadLabel: string;
  spreadIndex: number;
  spreadCount: number;
  role: string;
  period: string;
  duration: string;
  industry: string;
  keywords: string[];
  summary: string;
  phases?: ChapterPhase[];
  responsibilities: string[];
  highlights: string[];
  stack: string[];
}

/** Discriminated union consumed by the controller and page components. */
export type ResumePage = ResumeCoverPage | ResumeChapterPage;

/**
 * One face = half of a spread. Mobile portrait shows a single face at
 * a time instead of the two-page spread — each flip advances by one
 * face, not one spread, so content density is halved and readable
 * area doubles.
 *
 * Left and right faces map 1:1 to the existing
 * <template data-panel="{side}-{pageId}"> cache rendered by
 * ResumeBook.astro, so the mobile controller reuses the same
 * templates — it just indexes faces instead of pages.
 */
export interface ResumeFace {
  pageId: string;
  side: "left" | "right";
  chapterId: string;
  accent: string;
}

/**
 * Flatten pages into faces. Order: for each page, left face first
 * then right face. Mobile flip sequence is therefore:
 *   cover-L → cover-R → ch1-L → ch1-R → … → careerintl-ai-R
 */
export function toResumeFaces(pages: ResumePage[]): ResumeFace[] {
  return pages.flatMap((p) => [
    {
      pageId: p.pageId,
      side: "left" as const,
      chapterId: p.chapterId,
      accent: p.accent,
    },
    {
      pageId: p.pageId,
      side: "right" as const,
      chapterId: p.chapterId,
      accent: p.accent,
    },
  ]);
}

/**
 * Flatten cover + chapters into one page per spread. Preserves chapter
 * order and, within a chapter, spread order. The cover is prepended
 * so pageIndex 0 is always the cover.
 */
export function toResumePages(chapters: ResumeChapter[], cover: ResumeCoverPage): ResumePage[] {
  const total = chapters.length;
  const pages: ResumePage[] = [cover];
  for (const ch of chapters) {
    const count = ch.spreads.length;
    ch.spreads.forEach((spread, i) => {
      pages.push({
        kind: "chapter",
        pageId: `${ch.id}--${spread.id}`,
        chapterId: ch.id,
        chapterNum: ch.index,
        chapterTotal: total,
        company: ch.company,
        location: ch.location,
        accent: ch.accent,
        startYear: ch.startYear,
        endYear: ch.endYear,
        spreadLabel: spread.label,
        spreadIndex: i,
        spreadCount: count,
        role: spread.role,
        period: spread.period,
        duration: spread.duration,
        industry: spread.industry,
        keywords: spread.keywords,
        summary: spread.summary,
        phases: spread.phases,
        responsibilities: spread.responsibilities,
        highlights: spread.highlights,
        stack: spread.stack,
      });
    });
  }
  return pages;
}

export const resumeChapters: ResumeChapter[] = [
  {
    id: "yuerwang",
    index: 1,
    company: "育儿网",
    location: "南京",
    startYear: "'13",
    endYear: "'14",
    accent: "#4ade80",
    spreads: [
      {
        id: "default",
        label: "",
        role: "Full-Stack Engineer",
        period: "2013.01 – 2014.07",
        duration: "1 年 6 个月",
        industry: "互联网 · 母婴社区",
        keywords: ["PHP", "jQuery", "活动页开发", "评论系统", "前后端联调"],
        summary: "First chapter — 市场活动页面 + 互动功能；PHP + jQuery 全栈起步，由切图到接口联调。",
        responsibilities: [
          "参与市场部线上活动页面开发，配合需求快速实现页面展示与用户交互",
          "从基础切图 / 静态页面入手，逐步扩展到业务逻辑实现与接口联调",
          "开发页面评论、点赞、分享等互动功能，与论坛部门对接评论系统",
        ],
        highlights: [
          "支撑市场部线上活动落地（占位：如年 N+ 次活动），助力广告收入与品牌曝光",
          "独立完成活动页从需求 → 切图 → 交互 → 接口联调的全链路交付",
          "与论坛部门对接评论系统，打通评论 / 点赞 / 分享互动链路",
        ],
        stack: ["PHP", "MySQL", "jQuery", "HTML5", "CSS3"],
      },
    ],
  },
  {
    id: "haibei",
    index: 2,
    company: "海贝网络科技（益进）",
    location: "苏州",
    startYear: "'14",
    endYear: "'16",
    accent: "#00B8D9",
    spreads: [
      {
        id: "default",
        label: "",
        role: "Full-Stack Engineer",
        period: "2014.07 – 2016.11",
        duration: "2 年 4 个月",
        industry: "互联网 · 移动 APP",
        keywords: ["PHP", "APP 后端", "Elasticsearch", "Docker", "Jenkins", "Redis"],
        summary: "移动端 APP 后端 + DevOps —— PHP 接口服务、Elasticsearch 搜索、Docker 容器化。",
        responsibilities: [
          "独立负责移动端 APP 后端接口：用户认证 / 内容管理 / 搜索推荐 / 消息通知等核心模块；编写接口文档并与前端密切联调",
          "接入 Elasticsearch 作为搜索引擎，实现内容检索、模糊匹配与多条件过滤查询",
          "Docker 容器化 + Jenkins CI/CD 自动化流程（代码提交 → 线上发布全链路）；管理后台日常维护与 Bug 修复",
        ],
        highlights: [
          "独立完成 APP 后端 0 → 上线，2 个月交付核心业务模块",
          "Jenkins 流程引入 Docker 容器化，简化部署链路（占位：如部署时长 X → Y 分钟）",
          "高频接口接入 Redis 缓存，接口 P99 下降（占位：如 X → Y ms）",
        ],
        stack: ["PHP", "MySQL", "Redis", "Elasticsearch", "Docker", "Jenkins"],
      },
    ],
  },
  {
    id: "zhihuiya",
    index: 3,
    company: "智慧芽",
    location: "苏州",
    startYear: "'16",
    endYear: "'18",
    accent: "#FFAB00",
    spreads: [
      {
        id: "default",
        label: "",
        role: "Senior Backend Engineer",
        period: "2016.11 – 2018.09",
        duration: "1 年 10 个月",
        industry: "SaaS · 专利 / IP",
        keywords: ["用户中心", "表单引擎中台化", "Spring Cloud", "Kafka", "最终一致性", "权限系统"],
        summary: "SaaS 后端专精 — 用户中心 + 表单引擎中台化；参与单体到 Spring Cloud 微服务的架构演进。",
        responsibilities: [
          "用户中心模块：统一登录 / 组织架构 / 权限配置，支撑多子系统的身份识别与权限控制",
          "表单引擎研发 + 中台化重构：自定义字段 / 动态规则校验 / 可视化流程编排；构建统一接入层将表单数据按业务分发至下游微服务",
          "参与单体到 Spring Cloud 微服务架构演进（服务拆分 / 接口定义 / 注册调用）；落地本地事务 + Kafka + 补偿机制的跨服务数据最终一致性方案",
        ],
        highlights: [
          "用户中心（登录 / 组织架构 / 权限）支撑 10+ 子系统的身份识别与授权",
          "主导表单引擎中台化重构，统一接入层支撑 50+ 业务表单快速配置与上线",
          "参与 10+ 核心服务的 Spring Cloud 拆分；Kafka + 补偿机制保障跨服务数据最终一致",
        ],
        stack: ["Java", "Spring Cloud", "Kafka", "MySQL", "Redis"],
      },
    ],
  },
  {
    id: "wallstreet",
    index: 4,
    company: "华尔英赛",
    location: "苏州",
    startYear: "'18",
    endYear: "'20",
    accent: "#FF6C40",
    spreads: [
      {
        id: "default",
        label: "",
        role: "技术负责人",
        period: "2018.09 – 2020.12",
        duration: "2 年 3 个月",
        industry: "跨境电商 · ERP",
        keywords: ["Java", "Spring Boot", "微服务", "React（首次）", "Ant Design", "ERP 对接", "团队管理"],
        summary: "跨境电商 — 0→1 组建技术团队；微服务后端 + React 运营前端；Amazon / Walmart / ERP 多端数据打通。",
        responsibilities: [
          "0→1 组建技术团队并担任技术负责人，直接向老板汇报，统筹跨业务线技术需求落地",
          "Spring Boot 模块化后端 + React / Ant Design 运营管理前端；对接 Amazon / Walmart / 百胜 ERP / 自研 ERP，打通工厂→仓库→电商平台全链路",
          "公司独立站运维与持续优化：稳定性、页面加载性能、安全策略",
        ],
        highlights: [
          "0→1 搭建 20+ 微服务架构（可用性 99.9%），支撑跨境电商业务（占位：如订单量增长 X 倍）",
          "统一 Amazon / Walmart / 百胜 ERP / 自研 ERP / 独立站 等 5+ 系统数据模型，打通数据孤岛",
          "主导申请 20+ 软件著作权；牵头申报获评国家高新技术企业",
        ],
        stack: ["Java", "Spring Boot", "MySQL", "Redis", "React", "Ant Design"],
      },
    ],
  },
  {
    id: "careerintl",
    index: 5,
    company: "科锐国际",
    location: "苏州",
    startYear: "'20",
    endYear: "'26",
    accent: "#16a34a",
    /**
     * 5 年 4 个月分两段讲：
     *   ① 架构期 (2020.12 – 2023.06) — Java 服务架构 + 企业级前端 + 多端工程化
     *   ② AI 期  (2023.06 – 至今)    — Prompt → RAG / MS 匹配系统 → Agent / MCP → AI SDK / Harness 四级台阶
     *   （2020–2024 主要 Java，2025 之后前端 JS 重回主线 + AI 工程化）
     * 时间轴仍只是 1 个点（科锐国际），但书会连续展示两个跨页。
     */
    spreads: [
      {
        id: "arch",
        label: "架构期",
        role: "Senior Full-Stack Engineer",
        period: "2020.12 – 2023.06",
        duration: "2 年 6 个月",
        industry: "HR SaaS · 人才招聘平台",
        keywords: ["Spring Cloud", "整洁架构", "性能调优", "Elasticsearch", "灰度发布", "DataWorks"],
        summary: "一站式招聘平台（App · 小程序 · Web）— 单体 → Spring Cloud 微服务 + 整洁架构四层。",
        responsibilities: [
          "主导单体应用 → Spring Cloud 微服务架构重构；整洁架构四层（适配 / 应用 / 领域 / 基础设施）落地",
          "高可用基建：OpenResty + Gateway + Tomcat 集群 + 灰度发布；SQL / JVM / 组件复用多维度性能调优",
          "Elasticsearch 重构推荐/分发（自定义召回 + 排序）；DataWorks 打通跨业务线数据；LightMerge + CFD 提升团队协作效率",
        ],
        highlights: [
          "Elasticsearch 重构推荐/分发逻辑，核心业务指标（人均曝光 / 点击率 / 沟通转化）提升 25%+",
          "CFD 虚拟团队机制落地后系统故障 MTTR 降低约 20%；LightMerge 方案降低多分支集成成本",
          "主导单体 → Spring Cloud 微服务架构重构 + 集群灰度部署（占位：如 N+ 核心服务 / 可用性 99.X%）",
        ],
        stack: ["Java", "Spring Cloud", "MySQL", "Elasticsearch", "OpenResty", "React"],
      },
      {
        id: "ai",
        label: "AI 期",
        role: "LLM / Agent 方向",
        period: "2023.06 – 至今",
        duration: "2 年 10 个月",
        industry: "HR SaaS · AI 工程化",
        keywords: ["Prompt", "RAG", "向量检索", "Agent", "MCP", "Skills", "AI SDK"],
        summary: "Prompt → RAG → Agent → Harness —— AI 工程化四级台阶（Java → 重回 JS）。",
        phases: [
          {
            year: "2023",
            title: "GPT 出圈 · 简历智能化落地",
            items: [
              "首发「简历小助手」：解析 / 改写 / JD 对齐全链路，Prompt 工程 + Few-shot 调优",
              "SSE + WebSocket 双通道流式：App / Web / 小程序三端 Token 级实时下发",
            ],
          },
          {
            year: "2024",
            title: "语义匹配 · 向量检索 + 多路召回",
            items: [
              "主导 MS 匹配系统：从字面检索升级到语义向量，打通简历 ↔ JD 双向召回",
              "多路召回融合：Embedding × BM25 × 规则，Cross-encoder rerank 精排",
            ],
          },
          {
            year: "2025",
            title: "Agent 元年 · 上下文工程 + MCP",
            items: [
              "ReAct 循环 + 代码沙箱：观察 → 推理 → 行动，LLM 生成代码并在隔离环境中执行",
              "MCP 协议接入：统一工具抽象层，打通知识库检索 / SaaS 调用 / 沙箱能力",
            ],
          },
          {
            year: "2026",
            title: "TS 栈 · AI SDK + Agent Harness",
            items: [
              "技术栈迁移 TS + Vercel AI SDK：完全掌控 streaming / tool-calling / state",
              "自研 Agent Harness：工具注册 / 上下文裁剪 / 循环控制 / 断点恢复统一收口",
            ],
          },
        ],
        /**
         * Right page uses phases, not responsibilities/highlights —
         * those two arrays stay empty. highlights[0] IS rendered
         * though: the left page promotes it to "Key outcome" on
         * mobile (ChapterLeftPage's chapter-signature block). Without
         * this single entry, AI 期 would be the only spread missing
         * a Key outcome on mobile — visually inconsistent with the
         * other four chapters.
         */
        responsibilities: [],
        highlights: [
          "主导 AI 工程化四级演进（Prompt → RAG → Agent → Harness），落地生产级长任务闭环",
        ],
        stack: ["TypeScript", "AI SDK", "OpenAI / Anthropic", "MCP", "Elasticsearch", "Sandbox"],
      },
    ],
  },
];

/**
 * Cover page content. Sits at book page 0, outside the timeline, so
 * the reader opens on "who is this person" before diving into the
 * chronological chapters.
 *
 * HR read-order guided the copy:
 *   Left  — identity → positioning → contact → personality chips
 *   Right — I AM (self-statement) → WHAT I BRING (capabilities) →
 *           NOW CHASING (growth direction) → LOOKING FOR (fit filter)
 *
 * Placeholder strings are marked "（占位）" for fields that are
 * genuinely personal — swap for real values before publishing.
 */
export const resumeCover: ResumeCoverPage = {
  kind: "cover",
  pageId: "__cover",
  chapterId: "__cover",
  accent: "#16a34a",
  name: "Jonathan",
  role: "Full-Stack Engineer",
  location: "苏州 · China",
  /**
   * Pitch follows a three-beat structure: what I am → stack arc →
   * current edge. Stack arc reflects the real trajectory: backend
   * walked PHP → Java; frontend walked jQuery → React (首次 React
   * 在 2018 华尔英赛). HR skims the middle beat for tech breadth
   * and reads the outer beats for fit.
   */
  pitch:
    "全栈背景 13 年（PHP / Java / React），近 4 年专注 AI 工程化落地——从 Prompt 玩具，做到能在生产环境跑长任务的 Agent Harness。",
  avatarInitials: "J",
  stats: [
    { num: "13", label: "Years" },
    { num: "5", label: "Companies" },
    { num: "3", label: "Years AI" },
  ],
  contact: [
    {
      kind: "github",
      label: "GitHub",
      value: "github.com/zapvol",
      href: "https://github.com/zapvol/",
    },
    {
      kind: "email",
      label: "Email",
      value: "jianyang1209@outlook.com",
      href: "mailto:jianyang1209@outlook.com",
    },
    {
      kind: "blog",
      label: "Web",
      value: "zapvol.com",
      href: "https://www.zapvol.com",
    },
  ],
  interests: ["机械键盘", "周末骑行", "在家下厨", "陪娃长大"],
  education: "华侨大学 · 数学 · 本科",
  strengths: [
    {
      title: "End-to-end engineering",
      body: "后端 PHP / Java · Spring + 前端 jQuery → React · Electron",
    },
    {
      title: "AI engineering in production",
      body: "Prompt · RAG · Agent · MCP · AI SDK / Harness；关心可靠、可观测、token 成本",
    },
    {
      title: "Tech leadership",
      body: "带小组 · 跨团队评审 · 培养 junior；把复杂问题拆成可交付单元",
    },
  ],
  chasing: "长任务自主 Agent —— 可靠闭环、可观测、可预算。",
  lookingFor: "把工程当产品做的团队；AI 是一等公民，非点缀。",
};
