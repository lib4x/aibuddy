// Single source of truth for docs section/tab metadata.
// Consumed by:
//   - pages/docs/[...slug].astro             — sidebar, activeTab
//   - pages/docs/[lang]/index.astro          — root hub (grouped by tab)
//   - pages/docs/[lang]/[section]/index.astro — section hub, activeTab
//   - layouts/DocsLayout.astro                — header tabs, sidebar filter

export type Lang = "en" | "zh-cn";
export type TabKey = "app" | "bua" | "harness" | "ai-sdk" | "skills" | "business" | "practices";

export interface TabMeta {
  key: TabKey;
  label: Record<Lang, string>;
}

/**
 * Seven top-level tabs, grouped into three clusters:
 *
 *   [Product cluster — what Zapvol is]
 *     - app:       product implementation (install, scenarios, concepts, agent internals, operations) — multi-section tab
 *     - bua:       Browser Use Agent extension — Zapvol's own browser-control product
 *
 *   [Foundations cluster — what Zapvol is built on, abstract → concrete]
 *     - harness:   theoretical foundation — Anthropic's harness engineering thesis
 *     - ai-sdk:    the framework Zapvol uses — Vercel AI SDK internals
 *     - skills:    extension spec (agentskills.io) — theory + practice for authoring reusable skills
 *
 *   [Universals cluster — applies to any project]
 *     - business:  commercialization concerns applicable to any LLM agent product
 *     - practices: industry coding practices Zapvol follows
 *
 * Rationale: most readers enter via the product (app + bua), then either drill down into foundations
 * (harness → ai-sdk → skills, abstract to concrete) or step out to cross-cutting universals (business, practices).
 * Foundations are abstract-first (harness theory before the specific framework that implements it) — architect mindset.
 */
export const DOCS_TABS: TabMeta[] = [
  { key: "app", label: { en: "App", "zh-cn": "App" } },
  { key: "bua", label: { en: "BUA", "zh-cn": "BUA" } },
  { key: "harness", label: { en: "Harness", "zh-cn": "Harness" } },
  { key: "ai-sdk", label: { en: "AI SDK", "zh-cn": "AI SDK" } },
  { key: "skills", label: { en: "Skills", "zh-cn": "Skills" } },
  { key: "business", label: { en: "Business", "zh-cn": "商业" } },
  { key: "practices", label: { en: "Practices", "zh-cn": "实践" } },
];

export interface SectionMeta {
  key: string;
  tab: TabKey;
  order: number;
  label: Record<Lang, string>;
  description: Record<Lang, string>;
  /** Inner SVG markup for a 24x24 viewBox Lucide-style icon. */
  iconInner: string;
}

export const DOCS_SECTIONS: SectionMeta[] = [
  {
    key: "getting-started",
    tab: "app",
    order: 0,
    label: { en: "Getting Started", "zh-cn": "快速开始" },
    description: {
      en: "Set up Zapvol and run your first agent task in minutes.",
      "zh-cn": "安装 Zapvol，几分钟内跑通第一个 agent 任务。",
    },
    iconInner: '<circle cx="12" cy="12" r="10"/><polygon points="10 8 16 12 10 16 10 8"/>',
  },
  {
    key: "scenarios",
    tab: "app",
    order: 1,
    label: { en: "Scenarios", "zh-cn": "场景" },
    description: {
      en: "Concrete product use cases — HR operator scenarios showing what Zapvol does end-to-end.",
      "zh-cn": "具体产品用例——以 HR operator 视角端到端展示 Zapvol 做什么。",
    },
    iconInner:
      '<rect width="18" height="18" x="3" y="3" rx="2"/><path d="M8 7v10"/><path d="M16 7v10"/><path d="M3 12h18"/>',
  },
  {
    key: "concepts",
    tab: "app",
    order: 2,
    label: { en: "Concepts", "zh-cn": "概念" },
    description: {
      en: "Zapvol's coordination primitives and decision framework — delegation patterns, agent team architecture, mailbox semantics.",
      "zh-cn": "Zapvol 的协调原语与决策框架——委派模式、agent team 架构、mailbox 语义。",
    },
    iconInner:
      '<path d="M15 14c.2-1 .7-1.7 1.5-2.5 1-.9 1.5-2.2 1.5-3.5A6 6 0 0 0 6 8c0 1 .2 2.2 1.5 3.5.7.7 1.3 1.5 1.5 2.5"/><path d="M9 18h6"/><path d="M10 22h4"/>',
  },
  {
    key: "agent",
    tab: "app",
    order: 3,
    label: { en: "Agent", "zh-cn": "Agent 系统" },
    description: {
      en: "Agent system internals — engine, prompt assembly, compaction, tools, memory, sandbox, streaming, and subsystem integrations (BUA, MCP).",
      "zh-cn": "Agent 系统内部实现——引擎、prompt 装配、压缩、工具、内存、沙箱、流式输出,以及子系统集成(BUA、MCP)。",
    },
    iconInner:
      '<polygon points="12 2 2 7 12 12 22 7 12 2"/><polyline points="2 17 12 22 22 17"/><polyline points="2 12 12 17 22 12"/>',
  },
  {
    key: "platform",
    tab: "app",
    order: 4,
    label: { en: "Platform", "zh-cn": "平台基础" },
    description: {
      en: "Cross-cutting platform concerns shared by every subsystem — authentication, storage, secrets, networking.",
      "zh-cn": "所有子系统共用的横切平台基础——鉴权、存储、密钥、网络。",
    },
    iconInner:
      '<rect width="20" height="8" x="2" y="2" rx="2" ry="2"/><rect width="20" height="8" x="2" y="14" rx="2" ry="2"/><line x1="6" x2="6.01" y1="6" y2="6"/><line x1="6" x2="6.01" y1="18" y2="18"/>',
  },
  {
    key: "operations",
    tab: "app",
    order: 5,
    label: { en: "Operations", "zh-cn": "运维与可观测性" },
    description: {
      en: "Observability stack, log pipeline, dashboards — how to run and monitor Zapvol in production.",
      "zh-cn": "可观测栈、日志管道、仪表盘——在生产环境里运行并监控 Zapvol 的方法。",
    },
    iconInner:
      '<path d="M3 3v18h18"/><path d="M7 12l3-3 3 3 5-5"/><circle cx="7" cy="12" r="1"/><circle cx="10" cy="9" r="1"/><circle cx="13" cy="12" r="1"/><circle cx="18" cy="7" r="1"/>',
  },
  {
    key: "bua",
    tab: "bua",
    order: 6,
    label: { en: "BUA", "zh-cn": "BUA" },
    description: {
      en: "The Browser Use Agent — remote-control the user's logged-in browser under per-domain consent.",
      "zh-cn": "Browser Use Agent——在按域授权下远程操控用户已登录的浏览器。",
    },
    iconInner:
      '<circle cx="12" cy="12" r="10"/><path d="M12 2a14.5 14.5 0 0 0 0 20"/><path d="M12 2a14.5 14.5 0 0 1 0 20"/><path d="M2 12h20"/>',
  },
  {
    key: "harness-engineering",
    tab: "harness",
    order: 7,
    label: { en: "Harness Engineering", "zh-cn": "Harness Engineering" },
    description: {
      en: "Build agent harnesses — long-running flows, multi-agent coordination, context engineering.",
      "zh-cn": "构建 agent harness——长流程、多 agent 协同、上下文工程。",
    },
    iconInner:
      '<path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z"/>',
  },
  {
    key: "context-engineering",
    tab: "harness",
    order: 8,
    label: { en: "Context Engineering", "zh-cn": "Context Engineering" },
    description: {
      en: "Design theory for prompts, memory, and context lifecycle — treat the attention budget as a finite resource.",
      "zh-cn": "提示词、记忆与上下文生命周期的设计理论——把注意力预算视为稀缺资源。",
    },
    iconInner:
      '<path d="M12 2a4.5 4.5 0 0 0-4.5 4.5c0 1.5 .8 2.4 1.5 3 .4 .3 .5 .5 .5 1v.5a2 2 0 0 0 2 2h1a2 2 0 0 0 2-2v-.5c0-.5 .1-.7 .5-1 .7-.6 1.5-1.5 1.5-3A4.5 4.5 0 0 0 12 2z"/><path d="M10 21h4"/><path d="M10 18h4"/>',
  },
  {
    key: "claude-code",
    tab: "harness",
    order: 9,
    label: { en: "Claude Code Design", "zh-cn": "Claude Code 设计解析" },
    description: {
      en: "Reverse-engineer Claude Code — the reference agent harness — to extract design principles for building your own.",
      "zh-cn": "反向拆解 Claude Code 这个范例级 agent harness，沉淀可迁移到自研 agent 的设计原则。",
    },
    iconInner: '<path d="M9 18l-6-6 6-6"/><path d="M15 6l6 6-6 6"/><path d="M13 4l-2 16"/>',
  },
  {
    key: "ai-sdk",
    tab: "ai-sdk",
    order: 10,
    label: { en: "AI SDK Internals", "zh-cn": "AI SDK 底层机制" },
    description: {
      en: "Vercel AI SDK internals as they matter for building production agents — three-layer API, lifecycle ordering, message reference model, prepareStep semantics. Based on ai@^6.",
      "zh-cn":
        "从构建生产级 agent 的视角剖析 Vercel AI SDK 内部机制——三层 API、生命周期顺序、消息引用模型、prepareStep 语义。基于 ai@^6。",
    },
    iconInner: '<polyline points="16 18 22 12 16 6"/><polyline points="8 6 2 12 8 18"/>',
  },
  {
    key: "agent-skills",
    tab: "skills",
    order: 11,
    label: { en: "Agent Skills", "zh-cn": "Agent Skills" },
    description: {
      en: "Author and ship reusable skills that extend the agent's capabilities.",
      "zh-cn": "编写并分发可复用的 skills，扩展 agent 能力。",
    },
    iconInner:
      '<path d="M9.94 15.5A2 2 0 0 0 8.5 14.06l-6.14-1.58a.5.5 0 0 1 0-.96L8.5 9.94A2 2 0 0 0 9.94 8.5l1.58-6.14a.5.5 0 0 1 .96 0L14.06 8.5A2 2 0 0 0 15.5 9.94l6.14 1.58a.5.5 0 0 1 0 .96L15.5 14.06a2 2 0 0 0-1.44 1.44l-1.58 6.14a.5.5 0 0 1-.96 0z"/><path d="M20 3v4"/><path d="M22 5h-4"/><path d="M4 17v2"/><path d="M5 18H3"/>',
  },
  {
    key: "economics",
    tab: "business",
    order: 12,
    label: { en: "Economics", "zh-cn": "经济模型" },
    description: {
      en: "The economics of LLM products. Cost model, control mechanisms, and ROI framework — universal thinking for any LLM agent product.",
      "zh-cn": "LLM 产品的经济模型——成本结构、控制机制与 ROI 框架，适用于任何 LLM agent 产品的通用思考。",
    },
    iconInner:
      '<circle cx="8" cy="8" r="6"/><path d="M18.09 10.37A6 6 0 1 1 10.34 18"/><path d="M7 6h1v4"/><path d="m16.71 13.88.7.71-2.82 2.82"/>',
  },
  {
    key: "metrics",
    tab: "business",
    order: 13,
    label: { en: "Metrics", "zh-cn": "业务指标" },
    description: {
      en: "Planned — business metrics for LLM agent products: north-star, retention, unit economics, activation path.",
      "zh-cn": "规划中——LLM agent 产品的业务指标体系：北极星、留存、单位经济、激活路径。",
    },
    iconInner: '<path d="M3 3v18h18"/><path d="M18 17V9"/><path d="M13 17V5"/><path d="M8 17v-3"/>',
  },
  {
    key: "pricing",
    tab: "business",
    order: 14,
    label: { en: "Pricing", "zh-cn": "定价" },
    description: {
      en: "Planned — pricing strategy for LLM agent products: subscription, usage-based, hybrid, tier design, enterprise contracts.",
      "zh-cn": "规划中——LLM agent 产品的定价策略：订阅、按量、混合模式、tier 设计、企业合同。",
    },
    iconInner:
      '<path d="M12.586 2.586A2 2 0 0 0 11.172 2H4a2 2 0 0 0-2 2v7.172a2 2 0 0 0 .586 1.414l8.704 8.704a2.426 2.426 0 0 0 3.42 0l6.58-6.58a2.426 2.426 0 0 0 0-3.42z"/>',
  },
  {
    key: "growth",
    tab: "business",
    order: 15,
    label: { en: "Growth", "zh-cn": "增长" },
    description: {
      en: "Planned — growth mechanisms for agent products: activation, expansion, self-serve vs sales-led, referral, onboarding.",
      "zh-cn": "规划中——agent 产品的增长机制：激活、扩张、自助 vs 销售驱动、引荐与上线流程。",
    },
    iconInner:
      '<path d="M7 20h10"/><path d="M10 20c5.5-2.5.8-6.4 3-10"/><path d="M9.5 9.4c1.1.8 1.8 2.2 2.3 3.7-2 .4-3.5.4-4.8-.3-1.2-.6-2.3-1.9-3-4.2 2.8-.5 4.4 0 5.5.8z"/><path d="M14.1 6a7 7 0 0 0-1.1 4c1.9-.1 3.3-.6 4.3-1.4 1-1 1.6-2.3 1.7-4.6-2.7.1-4 1-4.9 2z"/>',
  },
  {
    key: "playbooks",
    tab: "business",
    order: 16,
    label: { en: "Playbooks", "zh-cn": "运营手册" },
    description: {
      en: "Planned — operational playbooks for customer success, onboarding, expansion, churn-save, and internal support.",
      "zh-cn": "规划中——客户成功、上线、扩张、流失挽救、内部支持的 playbook 集合。",
    },
    iconInner:
      '<path d="M10 2v8l3-3 3 3V2"/><path d="M4 19.5v-15A2.5 2.5 0 0 1 6.5 2H19a1 1 0 0 1 1 1v18a1 1 0 0 1-1 1H6.5a1 1 0 0 1 0-5H20"/>',
  },
  {
    key: "compliance",
    tab: "business",
    order: 17,
    label: { en: "Compliance", "zh-cn": "合规" },
    description: {
      en: "Planned — data compliance, audit trails, model output liability, and industry certifications (SOC2 / HIPAA / GDPR).",
      "zh-cn": "规划中——数据合规、审计、模型输出责任、行业认证（SOC2 / HIPAA / GDPR）相关考量。",
    },
    iconInner:
      '<path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z"/><path d="m9 12 2 2 4-4"/>',
  },
  {
    key: "practices",
    tab: "practices",
    order: 18,
    label: { en: "Practices", "zh-cn": "实践" },
    description: {
      en: "Engineering practices the Zapvol codebase follows — code conventions, testing approach, Git workflow, and other industry practices we adopt.",
      "zh-cn": "Zapvol 代码库遵循的工程实践——代码约定、测试方法、Git 工作流,以及其他我们采用的行业实践。",
    },
    iconInner:
      '<rect width="18" height="18" x="3" y="3" rx="2"/><path d="M3 9h18"/><path d="M3 15h18"/><path d="M9 3v18"/><path d="M15 3v18"/>',
  },
];

export function sectionByKey(key: string): SectionMeta | undefined {
  return DOCS_SECTIONS.find((s) => s.key === key);
}

export function sectionsByTab(tab: TabKey): SectionMeta[] {
  return DOCS_SECTIONS.filter((s) => s.tab === tab).sort((a, b) => a.order - b.order);
}

/**
 * First section of a tab — used as the tab's default landing when the user
 * clicks the tab in the header. Picks by `order` within the tab.
 */
export function firstSectionOfTab(tab: TabKey): SectionMeta | undefined {
  return sectionsByTab(tab)[0];
}

/** Title-case fallback when no metadata entry exists for a section key. */
export function fallbackSectionLabel(key: string): string {
  return key
    .split("-")
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(" ");
}

// ─────────────────────────────────────────────────────────────────────────
// Sidebar construction — shared by all three docs routes.
// ─────────────────────────────────────────────────────────────────────────

export interface SidebarItem {
  title: string;
  slug: string;
}

export interface SidebarGroup {
  label: string;
  iconInner?: string;
  order: number;
  items: SidebarItem[];
}

/** Minimal shape of an Astro content-collection entry we need. */
export interface SidebarDocEntry {
  id: string;
  data: {
    title: string;
    lang: Lang;
    order: number;
  };
}

/**
 * Build the sidebar groups for a language.
 *
 * - Filters by `lang` (other-language docs are dropped).
 * - If `opts.activeTab` is provided, only sections belonging to that tab
 *   appear — used on doc pages and section hubs for tab-scoped nav.
 * - Groups are ordered by `SectionMeta.order`; items inside each group
 *   retain the global `order` frontmatter sort.
 */
export function buildSidebar(
  docs: readonly SidebarDocEntry[],
  lang: Lang,
  opts?: { activeTab?: TabKey },
): SidebarGroup[] {
  const langDocs = docs
    .filter((doc) => doc.data.lang === lang)
    .slice()
    .sort((a, b) => a.data.order - b.data.order);

  const sections = new Map<string, SidebarGroup>();
  for (const doc of langDocs) {
    const parts = doc.id.split("/");
    const key = parts.length > 2 ? parts[1] : "general";
    const meta = sectionByKey(key);
    if (opts?.activeTab && meta && meta.tab !== opts.activeTab) continue;

    if (!sections.has(key)) {
      sections.set(key, {
        label: meta?.label[lang] ?? fallbackSectionLabel(key),
        iconInner: meta?.iconInner,
        order: meta?.order ?? 99,
        items: [],
      });
    }
    sections.get(key)!.items.push({ title: doc.data.title, slug: doc.id });
  }

  return [...sections.values()].sort((a, b) => a.order - b.order);
}
