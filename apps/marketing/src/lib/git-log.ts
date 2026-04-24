// Build-time helper: reads the last-commit ISO date for every file under
// src/content/docs via ONE `git log` subprocess, cached at module scope.
// Used by [...slug].astro to render "Last updated" on doc pages.
//
// Why a single bulk call: 132 docs × execSync ≈ seconds of build time. One
// `git log --name-only` pass gives us every file's most-recent commit date
// in a single subprocess.

import { execSync } from "node:child_process";

let cache: Map<string, string> | null = null;

function loadCache(): Map<string, string> {
  if (cache) return cache;
  const map = new Map<string, string>();
  try {
    // `git log --pretty=format:%cI --name-only -- <path>` emits, per commit:
    //   <iso-date>\n
    //   (blank)
    //   <file>\n<file>\n...
    //   (blank)
    // Commits are newest-first by default — first sighting of a file wins.
    const output = execSync("git log --pretty=format:%cI --name-only -- apps/marketing/src/content/docs", {
      encoding: "utf8",
      maxBuffer: 20 * 1024 * 1024,
      stdio: ["ignore", "pipe", "ignore"],
    });
    let currentDate: string | null = null;
    for (const raw of output.split("\n")) {
      const line = raw.trim();
      if (!line) continue;
      if (/^\d{4}-\d{2}-\d{2}T/.test(line)) {
        currentDate = line;
      } else if (currentDate && !map.has(line)) {
        map.set(line, currentDate);
      }
    }
  } catch {
    // Git unavailable (unlikely locally) or shallow clone (CI). Degrade
    // gracefully — callers get undefined, footer hides the date.
  }
  cache = map;
  return map;
}

/**
 * Returns the most-recent commit ISO date for the given Astro content-entry id,
 * or undefined if the file has no git history available.
 *
 * The entry id has no extension; we try `.md` then `.mdx`.
 */
export function getLastCommitDateForEntry(entryId: string): string | undefined {
  const base = `apps/marketing/src/content/docs/${entryId}`;
  const c = loadCache();
  return c.get(`${base}.md`) ?? c.get(`${base}.mdx`);
}
