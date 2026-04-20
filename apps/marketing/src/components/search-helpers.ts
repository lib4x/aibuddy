// Pure helpers + i18n strings for the docs search dialog.
// Extracted from DocsLayout.astro so they're independently testable
// (no DOM access, no side effects) and so the search component's
// script body stays focused on state-machine + DOM glue.

export type SectionMeta = { key: string; label: string };
export type ResultData = {
  url: string;
  meta?: { title?: string };
  excerpt?: string;
};
export type Lang = 'zh-CN' | 'en';

export function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function sectionKeyOfUrl(url: string): string {
  const m = url.match(/\/docs\/(?:en|zh-cn)\/([^/]+)/);
  return m?.[1] ?? '';
}

// Bucket results into ordered groups keyed by section. Sections present in
// `sectionsIndex` come first in their canonical order; any unknown sections
// (forgotten metadata mappings) are appended at the end so results never
// silently drop.
export function groupResults(
  data: ResultData[],
  sectionsIndex: SectionMeta[],
): Array<{ label: string; items: ResultData[] }> {
  const byKey = new Map<string, ResultData[]>();
  for (const d of data) {
    const key = sectionKeyOfUrl(d.url);
    if (!byKey.has(key)) byKey.set(key, []);
    byKey.get(key)!.push(d);
  }
  const known = new Set(sectionsIndex.map((s) => s.key));
  const ordered = sectionsIndex
    .filter((s) => byKey.has(s.key))
    .map((s) => ({ label: s.label, items: byKey.get(s.key)! }));
  for (const [key, items] of byKey) {
    if (!known.has(key)) ordered.push({ label: key, items });
  }
  return ordered;
}

// HTML templates as functions so styling lives in one place; result item
// + section header rules can be tweaked without hunting through state code.

export function renderResultItem(d: ResultData): string {
  const title = d.meta?.title ?? d.url;
  const excerpt = d.excerpt ?? '';
  // Matched terms in the excerpt are rendered as <mark> by pagefind. Style:
  // accent color + semibold, transparent bg (overrides browser default
  // yellow). Avoids stacking a 3rd background layer on top of the item's
  // hover/active bg — emphasis through color/weight reads cleaner at the
  // text-xs excerpt size than a chunky highlight block.
  return `
    <a href="${escapeHtml(d.url)}" data-result data-active="false"
      class="block rounded-lg px-3 py-2.5 hover:bg-surface-overlay">
      <div class="text-sm font-medium text-text-primary">${escapeHtml(title)}</div>
      <div class="mt-1 line-clamp-2 text-xs leading-relaxed text-text-secondary [&_mark]:bg-transparent [&_mark]:text-accent [&_mark]:font-semibold">
        ${excerpt}
      </div>
    </a>
  `;
}

export function renderResultGroups(
  groups: Array<{ label: string; items: ResultData[] }>,
): string {
  return groups
    .map(
      (g, idx) => `
        <div class="${idx > 0 ? 'mt-2 ' : ''}sticky top-0 z-10 bg-surface/95 px-3 pb-1.5 pt-2.5 text-xs font-medium text-text-tertiary backdrop-blur-sm">
          ${escapeHtml(g.label)}
        </div>
        ${g.items.map(renderResultItem).join('')}
      `,
    )
    .join('');
}

// i18n — single source of truth. To add a language, extend each entry.
const STRINGS = {
  unavailable: {
    'zh-CN': '搜索索引不可用 — 构建站点后启用搜索。',
    en: 'Search index unavailable — build the site to enable search.',
  },
  noResults: {
    'zh-CN': '没有匹配结果',
    en: 'No results',
  },
  noResultsHint: {
    'zh-CN': '换个关键词试试',
    en: 'Try a different keyword',
  },
} as const satisfies Record<string, Record<Lang, string>>;

export function t(key: keyof typeof STRINGS, lang: Lang): string {
  return STRINGS[key][lang] ?? STRINGS[key].en;
}

export function renderUnavailableState(lang: Lang): string {
  return `<div class="px-4 py-10 text-center text-xs text-text-tertiary">${t('unavailable', lang)}</div>`;
}

export function renderNoResultsState(lang: Lang): string {
  return `<div class="flex flex-col items-center gap-1 px-4 py-10 text-center">
    <div class="text-sm text-text-secondary">${t('noResults', lang)}</div>
    <div class="text-xs text-text-tertiary">${t('noResultsHint', lang)}</div>
  </div>`;
}
