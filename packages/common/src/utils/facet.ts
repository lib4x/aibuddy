/**
 * Canonical short value for an indexed / filterable facet column — company
 * `industry` / `stage` and the like. Returns the head token before any annotation
 * bracket or separator (（(，、), trimmed and length-capped.
 *
 * These columns are meant to hold ONE short token ("人工智能", "已上市"). Enrichment
 * agents sometimes emit verbose free-text with parenthetical annotations
 * ("人工智能（生成式AI与语音交互…）", "已上市（港交所 02438.HK…）"), which overflows cards
 * and breaks the filter facet. Apply this ON WRITE (so a short column never stores an
 * annotation, keeping the DB + index clean) and at the display layer as defense in depth.
 */
export function normalizeFacetValue(value: string, maxLen = 24): string {
  const head = value.split(/[（(，、]/)[0]?.trim() ?? "";
  const canonical = head || value.trim();
  return canonical.length > maxLen ? canonical.slice(0, maxLen) : canonical;
}
