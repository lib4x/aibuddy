#!/usr/bin/env node
/**
 * One-shot codemod: patch every SVG under apps/marketing/public/docs/images/
 * so that dark/light coloring follows the docs site's `data-theme` toggle,
 * not just the OS-level `prefers-color-scheme` media query.
 *
 * Why: SVGs are inlined into the docs page at build time. The page sets
 * `data-theme="dark|light"` on <html> based on the user's site-toggle choice,
 * but the SVGs only listened to `@media (prefers-color-scheme: dark)`, which
 * reflects OS preference and is NOT changed by the CSS `color-scheme`
 * property. Result: when the user's OS theme differed from their site
 * toggle, SVGs rendered with the wrong palette.
 *
 * Fix: after the existing `@media (prefers-color-scheme: dark) { ... }`
 * block, emit duplicated rules prefixed with `[data-theme="dark"] ...`
 * (so site-toggled dark wins over OS-light) and matching light rules
 * prefixed with `[data-theme="light"] ...` (so site-toggled light wins
 * over OS-dark). Higher specificity (attribute + class) ensures the
 * site toggle always overrides the media query when present, while
 * the original media query continues to work when an SVG is opened
 * directly outside the docs site.
 *
 * Idempotent: skips files that already contain a `[data-theme=` rule.
 */

const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "..", "apps", "marketing", "public", "docs", "images");

function walk(dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walk(full));
    else if (entry.isFile() && entry.name.endsWith(".svg")) out.push(full);
  }
  return out;
}

/**
 * Extract every "selector { decl }" rule from a CSS body string.
 * Returns array of { selector, body, raw }.
 */
function parseRules(cssBody) {
  const rules = [];
  // Match "<selector> { <body> }" allowing nested braces only one level deep
  // (these CSS bodies don't have nested @rules).
  const re = /([^{}]+?)\{([^{}]*)\}/g;
  let m;
  while ((m = re.exec(cssBody)) !== null) {
    const selector = m[1].trim();
    const body = m[2].trim();
    if (!selector || !body) continue;
    rules.push({ selector, body, raw: m[0] });
  }
  return rules;
}

function patchSvg(content) {
  // Skip if already patched.
  if (/\[data-theme=/.test(content)) return { content, changed: false, reason: "already patched" };

  // Find the dark-mode media query block. Need brace-balanced matching since
  // the body contains nested `selector { ... }` rules.
  const headerRe = /@media\s*\(\s*prefers-color-scheme:\s*dark\s*\)\s*\{/;
  const headerMatch = content.match(headerRe);
  if (!headerMatch) return { content, changed: false, reason: "no @media block found" };
  const bodyStart = headerMatch.index + headerMatch[0].length;
  let depth = 1;
  let i = bodyStart;
  while (i < content.length && depth > 0) {
    const ch = content[i];
    if (ch === "{") depth++;
    else if (ch === "}") depth--;
    i++;
  }
  if (depth !== 0) return { content, changed: false, reason: "unbalanced braces in @media" };
  const bodyEnd = i - 1; // index of the closing `}`
  const mediaEnd = i; // one past the closing `}`
  const mediaBody = content.slice(bodyStart, bodyEnd);
  const mediaMatch = { index: headerMatch.index, length: mediaEnd - headerMatch.index };
  const darkRules = parseRules(mediaBody);
  if (darkRules.length === 0) return { content, changed: false, reason: "media block has no rules" };

  // Locate where to insert: just after the closing `}` of the @media block.
  const insertAt = mediaMatch.index + mediaMatch.length;

  // For each dark rule, find the corresponding light default rule outside the media block.
  // The defaults live in the same <style>, before the @media block.
  const styleStart = content.indexOf("<style>");
  const styleEnd = content.indexOf("</style>");
  if (styleStart === -1 || styleEnd === -1) return { content, changed: false, reason: "no <style> tags" };

  // Light defaults = everything inside <style> before the @media block.
  const styleBeforeMedia = content.slice(styleStart + "<style>".length, mediaMatch.index);
  // Strip @font-face blocks and other @-rules from the light defaults pool —
  // we only care about `.foo { ... }` rules.
  const defaultsBody = styleBeforeMedia.replace(/@[^{}]+\{[\s\S]*?\}\s*/g, "");
  const lightRules = parseRules(defaultsBody);
  const lightBySelector = new Map(lightRules.map((r) => [r.selector, r.body]));

  // Build the override blocks.
  const indent = "    ";
  const darkLines = darkRules.map((r) => `${indent}[data-theme="dark"] ${r.selector} { ${r.body} }`).join("\n");

  const lightLines = darkRules
    .map((r) => {
      const lightBody = lightBySelector.get(r.selector);
      if (!lightBody) return null;
      return `${indent}[data-theme="light"] ${r.selector} { ${lightBody} }`;
    })
    .filter(Boolean)
    .join("\n");

  const block = `\n\n${indent}/* Site-toggled themes — override @media (prefers-color-scheme) when docs page sets data-theme. */\n${darkLines}${lightLines ? "\n" + lightLines : ""}`;

  const next = content.slice(0, insertAt) + block + content.slice(insertAt);
  return {
    content: next,
    changed: true,
    reason: `+${darkRules.length} dark / ${darkRules.length - (darkLines ? 0 : 0)} light overrides`,
  };
}

function main() {
  const files = walk(ROOT);
  let changed = 0;
  let skipped = 0;
  let failed = 0;
  for (const file of files) {
    try {
      const before = fs.readFileSync(file, "utf-8");
      const result = patchSvg(before);
      if (result.changed) {
        fs.writeFileSync(file, result.content);
        changed++;
      } else {
        skipped++;
        if (result.reason !== "already patched") {
          console.warn(`skip ${path.relative(ROOT, file)}: ${result.reason}`);
        }
      }
    } catch (err) {
      failed++;
      console.error(`fail ${path.relative(ROOT, file)}: ${err.message}`);
    }
  }
  console.log(`\nPatched ${changed}, skipped ${skipped}, failed ${failed}, total ${files.length}`);
}

main();
