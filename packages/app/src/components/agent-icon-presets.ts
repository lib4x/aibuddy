/**
 * Agent icon presets — Lucide icons + color combinations.
 *
 * Stored in agent.config.emoji as the preset `id` string.
 * Used by AgentAvatar (rendering) and IconPicker (admin editing).
 */

import type { ComponentType } from "react";
import {
  BarChart3,
  BookOpen,
  Brain,
  Briefcase,
  Code,
  Globe,
  Lightbulb,
  MessageCircle,
  Microscope,
  Pencil,
  Rocket,
  Search,
  Shield,
  Sparkles,
  Terminal,
  User,
  Wrench,
  Zap,
} from "lucide-react";

// ── Color palette ────────────────────────────────────────────

export interface IconColor {
  bg: string;
  fg: string;
}

export const ICON_COLORS: Record<string, IconColor> = {
  violet: { bg: "bg-violet-500/15", fg: "text-violet-600" },
  sky: { bg: "bg-sky-500/15", fg: "text-sky-600" },
  emerald: { bg: "bg-emerald-500/15", fg: "text-emerald-600" },
  amber: { bg: "bg-amber-500/15", fg: "text-amber-600" },
  rose: { bg: "bg-rose-500/15", fg: "text-rose-600" },
  indigo: { bg: "bg-indigo-500/15", fg: "text-indigo-600" },
  teal: { bg: "bg-teal-500/15", fg: "text-teal-600" },
  orange: { bg: "bg-orange-500/15", fg: "text-orange-600" },
  pink: { bg: "bg-pink-500/15", fg: "text-pink-600" },
};

// ── Presets ────────────────────────────────────────────────

export interface AgentIconPreset {
  id: string;
  icon: ComponentType<{ className?: string }>;
  color: string;
  label: string;
}

export const AGENT_ICON_PRESETS: AgentIconPreset[] = [
  // Development
  { id: "code-violet", icon: Code, color: "violet", label: "Developer" },
  { id: "terminal-violet", icon: Terminal, color: "violet", label: "Terminal" },
  { id: "wrench-violet", icon: Wrench, color: "violet", label: "Engineer" },

  // Creative
  { id: "pencil-sky", icon: Pencil, color: "sky", label: "Writer" },
  { id: "sparkles-sky", icon: Sparkles, color: "sky", label: "Creative" },
  { id: "lightbulb-sky", icon: Lightbulb, color: "sky", label: "Ideas" },

  // Analysis
  { id: "chart-emerald", icon: BarChart3, color: "emerald", label: "Analytics" },
  { id: "microscope-emerald", icon: Microscope, color: "emerald", label: "Research" },
  { id: "search-emerald", icon: Search, color: "emerald", label: "Search" },

  // Knowledge
  { id: "brain-amber", icon: Brain, color: "amber", label: "Thinking" },
  { id: "book-amber", icon: BookOpen, color: "amber", label: "Knowledge" },
  { id: "globe-amber", icon: Globe, color: "amber", label: "Web" },

  // Business
  { id: "briefcase-indigo", icon: Briefcase, color: "indigo", label: "Business" },
  { id: "shield-indigo", icon: Shield, color: "indigo", label: "Security" },
  { id: "user-indigo", icon: User, color: "indigo", label: "Assistant" },

  // Action
  { id: "zap-rose", icon: Zap, color: "rose", label: "Fast" },
  { id: "rocket-rose", icon: Rocket, color: "rose", label: "Launch" },
  { id: "message-teal", icon: MessageCircle, color: "teal", label: "Chat" },
];

export const DEFAULT_AGENT_ICON = "code-violet";

/** Lookup preset by id. Returns undefined if not found (legacy twemoji values). */
export function getAgentIconPreset(id: string | null | undefined): AgentIconPreset | undefined {
  if (!id) return undefined;
  return AGENT_ICON_PRESETS.find((p) => p.id === id);
}

/** Get color config by key */
export function getIconColor(colorKey: string): IconColor {
  return ICON_COLORS[colorKey] ?? ICON_COLORS.violet;
}
