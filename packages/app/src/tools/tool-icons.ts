/**
 * Lucide icon registry — capability-level (per tool config key).
 *
 * Bridges the platform-neutral string identifier in
 * `@aibuddy/common/TOOL_CONFIG_METAS[].icon` to a real lucide-react component.
 * The string lives in common so the rest of the metadata stays co-located;
 * common can't depend on React/lucide-react, so the actual component import
 * happens here.
 *
 * Adding a new tool:
 * 1. Set `icon: "<kebab-case-lucide-name>"` in TOOL_CONFIG_METAS (common).
 * 2. Import that lucide component below and add an entry to TOOL_ICONS keyed
 *    by the same kebab-case string.
 * `assertToolIconsConsistent()` (called at boot) will throw on drift.
 *
 * Per-tool-NAME icons (used in chat-stream tool-call cards) live in
 * `client-tool-configs.tsx` — that's a separate concern (per action vs per
 * capability). When the verbs are the same, default to inheriting from this
 * registry; only override there when the action verb genuinely differs from
 * the capability noun.
 */

import {
  BookMarked,
  Briefcase,
  Building2,
  CalendarPlus,
  CircleCheck,
  CircleQuestionMark,
  Clock,
  Flag,
  Folder,
  GitBranch,
  Globe,
  GraduationCap,
  History,
  Library,
  Lightbulb,
  ListChecks,
  ListPlus,
  Milestone,
  Network,
  NotebookText,
  Radar,
  ScanSearch,
  ShieldCheck,
  Target,
  Terminal,
  Users,
  UserSearch,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";

import { TOOL_CONFIG_METAS } from "@aibuddy/common";

export const TOOL_ICONS = {
  "book-marked": BookMarked,
  briefcase: Briefcase,
  "building-2": Building2,
  "calendar-plus": CalendarPlus,
  "circle-check": CircleCheck,
  "circle-question-mark": CircleQuestionMark,
  clock: Clock,
  flag: Flag,
  folder: Folder,
  "git-branch": GitBranch,
  globe: Globe,
  "graduation-cap": GraduationCap,
  history: History,
  library: Library,
  lightbulb: Lightbulb,
  "list-checks": ListChecks,
  "list-plus": ListPlus,
  milestone: Milestone,
  network: Network,
  "notebook-text": NotebookText,
  radar: Radar,
  "scan-search": ScanSearch,
  "shield-check": ShieldCheck,
  target: Target,
  terminal: Terminal,
  users: Users,
  "user-search": UserSearch,
} as const satisfies Record<string, LucideIcon>;

export type ToolIconName = keyof typeof TOOL_ICONS;

/**
 * Resolve a capability icon by name. Returns null if the icon isn't registered
 * (callers should fall back to a generic glyph). `assertToolIconsConsistent`
 * guarantees this never returns null for any key declared in TOOL_CONFIG_METAS.
 */
export function getToolIcon(name: string): LucideIcon | null {
  return name in TOOL_ICONS ? TOOL_ICONS[name as ToolIconName] : null;
}

/**
 * Startup consistency check — must run before any UI mounts.
 *
 * Throws if any TOOL_CONFIG_METAS entry references an icon name that has no
 * matching lucide-react import in TOOL_ICONS. Warns (non-fatal) on orphan
 * TOOL_ICONS entries — unused mappings, harmless but worth knowing.
 *
 * Wire alongside `assertClientToolConfigsConsistent` in apps/{web,desktop}.
 */
export function assertToolIconsConsistent(): void {
  const missing: string[] = [];
  for (const meta of TOOL_CONFIG_METAS) {
    if (!(meta.icon in TOOL_ICONS)) {
      missing.push(`  ${meta.key} → "${meta.icon}"`);
    }
  }
  if (missing.length > 0) {
    throw new Error(
      [
        "TOOL_ICONS missing lucide-react component for icon name(s) referenced by TOOL_CONFIG_METAS:",
        ...missing,
        "  Fix: add the import + entry in packages/app/src/tools/tool-icons.ts.",
      ].join("\n"),
    );
  }

  const declared = new Set(TOOL_CONFIG_METAS.map((m) => m.icon));
  const orphans = Object.keys(TOOL_ICONS).filter((name) => !declared.has(name));
  if (orphans.length > 0) {
    console.warn(
      `[tool-icons] orphan entries (no TOOL_CONFIG_METAS references): ${orphans.join(", ")}. ` +
        `Either delete them or wire them to a tool's icon field.`,
    );
  }
}
