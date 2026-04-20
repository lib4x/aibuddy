// Single source of truth for docs section/tab metadata.
// Consumed by:
//   - pages/docs/[...slug].astro             — sidebar, activeTab
//   - pages/docs/[lang]/index.astro          — root hub (grouped by tab)
//   - pages/docs/[lang]/[section]/index.astro — section hub, activeTab
//   - layouts/DocsLayout.astro                — header tabs, sidebar filter

export type Lang = 'en' | 'zh-cn'
export type TabKey = 'zapvol' | 'harness' | 'skills' | 'bua' | 'patterns'

export interface TabMeta {
  key: TabKey
  label: Record<Lang, string>
}

/**
 * Five top-level tabs. Each represents a distinct content theme:
 *   - zapvol:   product docs (install, architecture) — the only multi-section tab
 *   - harness:  Anthropic's harness engineering thesis
 *   - skills:   agentskills.io spec + authoring
 *   - bua:      Browser Use Agent extension
 *   - patterns: code conventions used across Zapvol
 */
export const DOCS_TABS: TabMeta[] = [
  { key: 'zapvol', label: { en: 'Zapvol', 'zh-cn': 'Zapvol' } },
  { key: 'harness', label: { en: 'Harness', 'zh-cn': 'Harness' } },
  { key: 'skills', label: { en: 'Skills', 'zh-cn': 'Skills' } },
  { key: 'bua', label: { en: 'BUA', 'zh-cn': 'BUA' } },
  { key: 'patterns', label: { en: 'Patterns', 'zh-cn': 'Patterns' } },
]

export interface SectionMeta {
  key: string
  tab: TabKey
  order: number
  label: Record<Lang, string>
  description: Record<Lang, string>
  /** Inner SVG markup for a 24x24 viewBox Lucide-style icon. */
  iconInner: string
}

export const DOCS_SECTIONS: SectionMeta[] = [
  {
    key: 'getting-started',
    tab: 'zapvol',
    order: 0,
    label: { en: 'Getting Started', 'zh-cn': '快速开始' },
    description: {
      en: 'Set up Zapvol and run your first agent task in minutes.',
      'zh-cn': '安装 Zapvol，几分钟内跑通第一个 agent 任务。',
    },
    iconInner:
      '<circle cx="12" cy="12" r="10"/><polygon points="10 8 16 12 10 16 10 8"/>',
  },
  {
    key: 'architecture',
    tab: 'zapvol',
    order: 1,
    label: { en: 'Architecture', 'zh-cn': 'Architecture' },
    description: {
      en: 'How the monorepo, packages, and runtime pieces fit together.',
      'zh-cn': 'monorepo、包结构和运行时各组件如何协同工作。',
    },
    iconInner:
      '<polygon points="12 2 2 7 12 12 22 7 12 2"/><polyline points="2 17 12 22 22 17"/><polyline points="2 12 12 17 22 12"/>',
  },
  {
    key: 'harness-engineering',
    tab: 'harness',
    order: 2,
    label: { en: 'Harness Engineering', 'zh-cn': 'Harness Engineering' },
    description: {
      en: 'Build agent harnesses — long-running flows, multi-agent coordination, context engineering.',
      'zh-cn': '构建 agent harness——长流程、多 agent 协同、上下文工程。',
    },
    iconInner:
      '<path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z"/>',
  },
  {
    key: 'agent-skills',
    tab: 'skills',
    order: 3,
    label: { en: 'Agent Skills', 'zh-cn': 'Agent Skills' },
    description: {
      en: "Author and ship reusable skills that extend the agent's capabilities.",
      'zh-cn': '编写并分发可复用的 skills，扩展 agent 能力。',
    },
    iconInner:
      '<path d="M9.94 15.5A2 2 0 0 0 8.5 14.06l-6.14-1.58a.5.5 0 0 1 0-.96L8.5 9.94A2 2 0 0 0 9.94 8.5l1.58-6.14a.5.5 0 0 1 .96 0L14.06 8.5A2 2 0 0 0 15.5 9.94l6.14 1.58a.5.5 0 0 1 0 .96L15.5 14.06a2 2 0 0 0-1.44 1.44l-1.58 6.14a.5.5 0 0 1-.96 0z"/><path d="M20 3v4"/><path d="M22 5h-4"/><path d="M4 17v2"/><path d="M5 18H3"/>',
  },
  {
    key: 'bua',
    tab: 'bua',
    order: 4,
    label: { en: 'BUA', 'zh-cn': 'BUA' },
    description: {
      en: "The Browser Use Agent — remote-control the user's logged-in browser under per-domain consent.",
      'zh-cn': 'Browser Use Agent——在按域授权下远程操控用户已登录的浏览器。',
    },
    iconInner:
      '<circle cx="12" cy="12" r="10"/><path d="M12 2a14.5 14.5 0 0 0 0 20"/><path d="M12 2a14.5 14.5 0 0 1 0 20"/><path d="M2 12h20"/>',
  },
  {
    key: 'patterns',
    tab: 'patterns',
    order: 5,
    label: { en: 'Patterns', 'zh-cn': 'Patterns' },
    description: {
      en: 'Coding conventions used across the Zapvol codebase.',
      'zh-cn': '贯穿 Zapvol 代码库的编码约定。',
    },
    iconInner:
      '<rect width="18" height="18" x="3" y="3" rx="2"/><path d="M3 9h18"/><path d="M3 15h18"/><path d="M9 3v18"/><path d="M15 3v18"/>',
  },
]

export function sectionByKey(key: string): SectionMeta | undefined {
  return DOCS_SECTIONS.find((s) => s.key === key)
}

export function sectionsByTab(tab: TabKey): SectionMeta[] {
  return DOCS_SECTIONS.filter((s) => s.tab === tab).sort((a, b) => a.order - b.order)
}

/**
 * First section of a tab — used as the tab's default landing when the user
 * clicks the tab in the header. Picks by `order` within the tab.
 */
export function firstSectionOfTab(tab: TabKey): SectionMeta | undefined {
  return sectionsByTab(tab)[0]
}

/** Title-case fallback when no metadata entry exists for a section key. */
export function fallbackSectionLabel(key: string): string {
  return key
    .split('-')
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ')
}

// ─────────────────────────────────────────────────────────────────────────
// Sidebar construction — shared by all three docs routes.
// ─────────────────────────────────────────────────────────────────────────

export interface SidebarItem {
  title: string
  slug: string
}

export interface SidebarGroup {
  label: string
  iconInner?: string
  order: number
  items: SidebarItem[]
}

/** Minimal shape of an Astro content-collection entry we need. */
export interface SidebarDocEntry {
  id: string
  data: {
    title: string
    lang: Lang
    order: number
  }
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
  opts?: { activeTab?: TabKey }
): SidebarGroup[] {
  const langDocs = docs
    .filter((doc) => doc.data.lang === lang)
    .slice()
    .sort((a, b) => a.data.order - b.data.order)

  const sections = new Map<string, SidebarGroup>()
  for (const doc of langDocs) {
    const parts = doc.id.split('/')
    const key = parts.length > 2 ? parts[1] : 'general'
    const meta = sectionByKey(key)
    if (opts?.activeTab && meta && meta.tab !== opts.activeTab) continue

    if (!sections.has(key)) {
      sections.set(key, {
        label: meta?.label[lang] ?? fallbackSectionLabel(key),
        iconInner: meta?.iconInner,
        order: meta?.order ?? 99,
        items: [],
      })
    }
    sections.get(key)!.items.push({ title: doc.data.title, slug: doc.id })
  }

  return [...sections.values()].sort((a, b) => a.order - b.order)
}
