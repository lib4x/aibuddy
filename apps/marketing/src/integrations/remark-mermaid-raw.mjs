/**
 * remark-mermaid-raw — transform ```mermaid code fences into raw HTML <div class="mermaid"> blocks.
 *
 * Why: the mermaid library renders diagrams from DOM elements with class="mermaid". This plugin
 * lets authors write diagrams as normal fenced code blocks in `.md` / `.mdx` files; the client-side
 * script in DocsLayout dynamically imports mermaid and calls mermaid.run() on these elements.
 *
 * The fence is replaced BEFORE Shiki runs, so the Mermaid source isn't syntax-highlighted as code.
 */

export default function remarkMermaidRaw() {
  return (tree) => walk(tree);
}

function walk(node) {
  if (!node.children || !Array.isArray(node.children)) return;
  for (let i = 0; i < node.children.length; i++) {
    const child = node.children[i];
    if (child.type === "code" && child.lang === "mermaid") {
      node.children[i] = {
        type: "html",
        value: `<div class="mermaid">${escapeHtml(child.value)}</div>`,
      };
    } else {
      walk(child);
    }
  }
}

/**
 * Minimal HTML escaping — only `&` and `<` are escaped.
 *
 * `>` is intentionally preserved because Mermaid's sequenceDiagram syntax uses
 * `->>` and `-->>` for message arrows. Escaping `>` to `&gt;` breaks parsing.
 * Quotes are also preserved since the content sits inside a `<div>` (not an attribute).
 */
function escapeHtml(s) {
  return s.replace(/[&<]/g, (c) => ({ "&": "&amp;", "<": "&lt;" })[c]);
}
