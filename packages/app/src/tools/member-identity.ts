/**
 * Member visual identity — maps a team member's `agentType` to a lucide icon
 * and assigns a per-member color tint by roster index.
 *
 * Why this exists: a team member is an *entity* (a running agent), not an
 * *action* like read_file. The roster therefore departs from the monochrome
 * tool-row register and gives each member a tinted role icon so the roster is
 * scannable at a glance — mirroring the marketing showcase's `.team-row` design.
 *
 * The icon is chosen by agentType (what the member does); the color is chosen
 * by index (a deterministic rotation, NOT random — same member keeps its hue
 * across re-renders). Text stays neutral; only the icon carries the hue.
 */

import {
  Bot,
  Code,
  FileText,
  FlaskConical,
  Globe,
  LibraryBig,
  PenTool,
  Scale,
  Search,
  ShieldCheck,
  TrendingUp,
  type LucideIcon,
} from "lucide-react";

// agentType (lowercased) → role icon. Keys cover the built-in subagent types
// plus common ad-hoc role names a Coordinator might choose. Unknown types fall back
// to a generic agent glyph — never throws.
const AGENT_TYPE_ICONS: Record<string, LucideIcon> = {
  research: Search,
  researcher: Search,
  browser: Globe,
  web: Globe,
  "code-reviewer": ShieldCheck,
  reviewer: ShieldCheck,
  security: ShieldCheck,
  engineer: Code,
  coder: Code,
  developer: Code,
  writer: PenTool,
  docs: FileText,
  documentation: FileText,
  test: FlaskConical,
  qa: FlaskConical,
  analyst: TrendingUp,
  legal: Scale,
  knowledge: LibraryBig,
  general: Bot,
};

// `agentType` may be undefined mid-stream: while team_create's input is still
// streaming, a member object can arrive as `{ name }` before its `agentType`
// field parses in. Treat that (and any unknown type) as the generic fallback.
export function iconForAgentType(agentType: string | undefined): LucideIcon {
  return (agentType ? AGENT_TYPE_ICONS[agentType.toLowerCase()] : undefined) ?? Bot;
}

// Tailwind class pair per tint slot — `icon` colors the glyph, `bg` is the
// soft circle behind it. Direct color utilities (not semantic tokens) are the
// established convention for per-entity coloring here (see team-inline.tsx's
// `text-blue-500` / `text-amber-500`).
interface MemberTint {
  icon: string;
  bg: string;
}

const MEMBER_TINTS: MemberTint[] = [
  { icon: "text-indigo-500", bg: "bg-indigo-500/10" },
  { icon: "text-teal-500", bg: "bg-teal-500/10" },
  { icon: "text-amber-500", bg: "bg-amber-500/10" },
  { icon: "text-rose-500", bg: "bg-rose-500/10" },
  { icon: "text-blue-500", bg: "bg-blue-500/10" },
  { icon: "text-violet-500", bg: "bg-violet-500/10" },
];

export function memberTint(index: number): MemberTint {
  return MEMBER_TINTS[index % MEMBER_TINTS.length];
}
