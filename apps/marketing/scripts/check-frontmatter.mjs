/**
 * Reject docs frontmatter where `description` was YAML-serialized as a
 * complex mapping ("? key : value"). This happens when the prose contains
 * a literal `: ` (half-width colon + space) and an auto-formatter rewrites
 * the description into ?-key/:-value form. Astro's content collection
 * schema then receives an object instead of a string and refuses the build.
 *
 * See doc-prose.md rule 8.
 */
import { glob, readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = join(__dirname, "..", "src", "content", "docs");

const BAD_PATTERN = /^description:[ \t]*\r?\n[ \t]+\?[ \t]/m;

let badCount = 0;
let checkedCount = 0;

for await (const rel of glob("**/*.{md,mdx}", { cwd: root })) {
  checkedCount++;
  const path = join(root, rel);
  const text = await readFile(path, "utf8");
  const fmMatch = text.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  if (!fmMatch) continue;
  const fm = fmMatch[1];
  if (!BAD_PATTERN.test(fm)) continue;
  const lines = fm.split(/\r?\n/);
  const idx = lines.findIndex((l) => /^[ \t]+\?[ \t]/.test(l));
  const lineNo = idx + 2;
  const displayPath = rel.replace(/\\/g, "/");
  console.error(
    `FAIL ${displayPath}:${lineNo} — description is YAML complex mapping (?/:). Use \`description: >-\` block scalar instead.`,
  );
  badCount++;
}

if (badCount > 0) {
  console.error(`\n${badCount} file(s) need fixing. See doc-prose.md rule 8.`);
  process.exit(1);
}

console.log(`OK frontmatter check passed (${checkedCount} files)`);
