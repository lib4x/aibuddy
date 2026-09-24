/**
 * Rehype wiring for knowledge citations — `[label](kb://…)` links in agent answers
 * become `<kbcitation href="kb://…">` elements the renderer maps to a chip.
 *
 * Streamdown's default rehype chain is raw → sanitize → harden. Sanitize strips
 * unknown elements and non-web protocols, and harden rewrites any remaining
 * non-web link to "[blocked]" — both correct for ordinary links, which must keep
 * that treatment. So the conversion runs BEFORE sanitize, and sanitize's schema is
 * widened by exactly one element (`kbcitation`), one attribute (its `href`) and one
 * protocol (`kb`). Harden never sees the citation: it only inspects `<a>` / `<img>`.
 */

import { defaultRehypePlugins } from "streamdown";

/** The custom element `kb://` links are converted into. */
export const KNOWLEDGE_CITATION_TAG = "kbcitation";

interface HastNode {
  type: string;
  tagName?: string;
  properties?: Record<string, unknown>;
  children?: HastNode[];
}

/** Structural subset of rehype-sanitize's schema — the three fields widened here. */
interface SanitizeSchema {
  tagNames?: string[];
  attributes?: Record<string, unknown[]>;
  protocols?: Record<string, string[]>;
  [key: string]: unknown;
}

type RehypePlugin = (typeof defaultRehypePlugins)[keyof typeof defaultRehypePlugins];

/** `<a href="kb://…">` → `<kbcitation href="kb://…">`; every other link is untouched. */
export function rehypeKnowledgeCitations() {
  const visit = (node: HastNode) => {
    if (
      node.type === "element" &&
      node.tagName === "a" &&
      typeof node.properties?.href === "string" &&
      node.properties.href.startsWith("kb://")
    ) {
      node.tagName = KNOWLEDGE_CITATION_TAG;
    }
    node.children?.forEach(visit);
  };
  return (tree: HastNode) => visit(tree);
}

function widenSanitize(entry: RehypePlugin): RehypePlugin {
  if (!Array.isArray(entry)) return entry;
  const [plugin, schema = {}] = entry as unknown as [unknown, SanitizeSchema];
  const widened: SanitizeSchema = {
    ...schema,
    tagNames: [...(schema.tagNames ?? []), KNOWLEDGE_CITATION_TAG],
    attributes: { ...schema.attributes, [KNOWLEDGE_CITATION_TAG]: ["href"] },
    protocols: { ...schema.protocols, href: [...(schema.protocols?.href ?? []), "kb"] },
  };
  return [plugin, widened] as unknown as RehypePlugin;
}

/** Streamdown's default rehype chain with knowledge citations spliced in before sanitize. */
export function buildRehypePluginsWithCitations(): RehypePlugin[] {
  const { raw, sanitize, harden, ...rest } = defaultRehypePlugins as Record<string, RehypePlugin>;
  return [
    raw,
    rehypeKnowledgeCitations as unknown as RehypePlugin,
    widenSanitize(sanitize),
    harden,
    ...Object.values(rest),
  ].filter((p): p is RehypePlugin => p !== undefined);
}
