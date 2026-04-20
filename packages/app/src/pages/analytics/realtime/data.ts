export type ConnectionStatus = "live" | "reconnecting" | "offline";

export type TimeWindow = "5m" | "15m" | "1h";

export interface KpiDatum {
  id: "activeTasks" | "tasksPerMin" | "tokensPerMin" | "successRate";
  value: string;
  rawValue: number;
  deltaPct: number;
  icon: string;
  accent: string;
  accentBg: string;
}

export interface ThroughputPoint {
  t: string;
  completed: number;
  started: number;
  failed: number;
  tokens: number;
}

export interface ToolMixDatum {
  tool: string;
  calls: number;
}

export interface ModelMixDatum {
  model: string;
  tokens: number;
  color: string;
}

export interface TierBarDatum {
  tier: string;
  running: number;
  queued: number;
  completed: number;
}

export type FeedEventKind = "taskStarted" | "taskCompleted" | "taskFailed" | "toolInvoked" | "sessionGranted";

export interface FeedEvent {
  id: string;
  kind: FeedEventKind;
  primary: string;
  secondary: string;
  relativeTime: string;
}

export type RunningTaskStatus = "running" | "streaming" | "tool";

export interface RunningTask {
  id: string;
  title: string;
  user: string;
  model: string;
  tier: "lite" | "pro" | "ultra";
  currentTool: string | null;
  status: RunningTaskStatus;
  elapsedSec: number;
  tokens: number;
  startedAt: string;
}

export const realtimeKpis: KpiDatum[] = [
  {
    id: "activeTasks",
    value: "47",
    rawValue: 47,
    deltaPct: 12,
    icon: "mdi:pulse",
    accent: "text-cyan-500",
    accentBg: "bg-cyan-500/10",
  },
  {
    id: "tasksPerMin",
    value: "18.4",
    rawValue: 18.4,
    deltaPct: 5.2,
    icon: "mdi:rocket-launch-outline",
    accent: "text-violet-500",
    accentBg: "bg-violet-500/10",
  },
  {
    id: "tokensPerMin",
    value: "312k",
    rawValue: 312000,
    deltaPct: -3.1,
    icon: "mdi:chip",
    accent: "text-amber-500",
    accentBg: "bg-amber-500/10",
  },
  {
    id: "successRate",
    value: "97.8%",
    rawValue: 97.8,
    deltaPct: 0.4,
    icon: "mdi:check-circle-outline",
    accent: "text-emerald-500",
    accentBg: "bg-emerald-500/10",
  },
];

export const throughputSeries: ThroughputPoint[] = Array.from({ length: 30 }, (_, i) => {
  const minutes = 29 - i;
  const base = 14 + Math.sin(i / 3) * 4 + (i % 5 === 0 ? 3 : 0);
  const tokenBase = 260_000 + Math.sin(i / 4) * 40_000 + Math.cos(i / 2) * 20_000;
  return {
    t: `-${minutes}m`,
    started: Math.round(base + Math.random() * 3),
    completed: Math.round(base - 1 + Math.random() * 2),
    failed: i % 7 === 0 ? 1 : 0,
    tokens: Math.round(tokenBase + Math.random() * 30_000),
  };
});

export const toolMix: ToolMixDatum[] = [
  { tool: "read_file", calls: 412 },
  { tool: "grep", calls: 318 },
  { tool: "browser", calls: 204 },
  { tool: "shell", calls: 186 },
  { tool: "write_file", calls: 142 },
  { tool: "fetch", calls: 97 },
  { tool: "task", calls: 74 },
  { tool: "memory", calls: 61 },
  { tool: "complete", calls: 55 },
  { tool: "edit_file", calls: 48 },
];

export const modelMix: ModelMixDatum[] = [
  { model: "opus-4-7", tokens: 4_820_000, color: "var(--color-chart-1)" },
  { model: "sonnet-4-6", tokens: 3_140_000, color: "var(--color-chart-2)" },
  { model: "haiku-4-5", tokens: 1_020_000, color: "var(--color-chart-3)" },
  { model: "gpt-4o", tokens: 680_000, color: "var(--color-chart-4)" },
  { model: "other", tokens: 240_000, color: "var(--color-chart-5)" },
];

export const tierBar: TierBarDatum[] = [
  { tier: "Lite", running: 12, queued: 3, completed: 148 },
  { tier: "Pro", running: 24, queued: 5, completed: 276 },
  { tier: "Ultra", running: 11, queued: 1, completed: 92 },
];

export const feedEvents: FeedEvent[] = [
  {
    id: "e1",
    kind: "taskCompleted",
    primary: "Summarize Q1 revenue report",
    secondary: "user@acme.io · 8.4k tokens · 24s",
    relativeTime: "just now",
  },
  {
    id: "e2",
    kind: "toolInvoked",
    primary: "browser.click",
    secondary: "task #t_8h2 · mail.google.com",
    relativeTime: "3s ago",
  },
  {
    id: "e3",
    kind: "taskStarted",
    primary: "Refactor billing webhook",
    secondary: "dev@acme.io · pro · opus-4-7",
    relativeTime: "12s ago",
  },
  {
    id: "e4",
    kind: "sessionGranted",
    primary: "github.com · tab 4821",
    secondary: "TTL 15m · user-initiated",
    relativeTime: "22s ago",
  },
  {
    id: "e5",
    kind: "toolInvoked",
    primary: "shell.bash",
    secondary: "task #t_8h0 · pnpm test",
    relativeTime: "41s ago",
  },
  {
    id: "e6",
    kind: "taskFailed",
    primary: "Scrape competitor pricing",
    secondary: "ops@acme.io · scope_violation",
    relativeTime: "1m ago",
  },
  {
    id: "e7",
    kind: "taskCompleted",
    primary: "Generate release notes",
    secondary: "pm@acme.io · 2.1k tokens · 9s",
    relativeTime: "1m ago",
  },
  {
    id: "e8",
    kind: "toolInvoked",
    primary: "read_file",
    secondary: "task #t_8gw · packages/backend/src/…",
    relativeTime: "2m ago",
  },
  {
    id: "e9",
    kind: "taskStarted",
    primary: "Draft customer onboarding email",
    secondary: "growth@acme.io · lite · haiku-4-5",
    relativeTime: "2m ago",
  },
  {
    id: "e10",
    kind: "taskCompleted",
    primary: "Classify support tickets",
    secondary: "support@acme.io · 14.2k tokens · 38s",
    relativeTime: "3m ago",
  },
];

export const runningTasks: RunningTask[] = [
  {
    id: "t_8h4",
    title: "Refactor billing webhook to handle retries",
    user: "dev@acme.io",
    model: "opus-4-7",
    tier: "pro",
    currentTool: "edit_file",
    status: "tool",
    elapsedSec: 182,
    tokens: 24_180,
    startedAt: "10:14:22",
  },
  {
    id: "t_8h3",
    title: "Reconcile Stripe payouts against ledger",
    user: "fin@acme.io",
    model: "opus-4-7",
    tier: "ultra",
    currentTool: "shell",
    status: "tool",
    elapsedSec: 97,
    tokens: 11_620,
    startedAt: "10:15:47",
  },
  {
    id: "t_8h2",
    title: "Fetch unread Gmail threads (browser)",
    user: "exec@acme.io",
    model: "sonnet-4-6",
    tier: "pro",
    currentTool: "browser",
    status: "tool",
    elapsedSec: 64,
    tokens: 4_050,
    startedAt: "10:16:20",
  },
  {
    id: "t_8h1",
    title: "Draft customer onboarding email",
    user: "growth@acme.io",
    model: "haiku-4-5",
    tier: "lite",
    currentTool: null,
    status: "streaming",
    elapsedSec: 12,
    tokens: 820,
    startedAt: "10:17:12",
  },
  {
    id: "t_8h0",
    title: "Run integration tests and summarize failures",
    user: "qa@acme.io",
    model: "sonnet-4-6",
    tier: "pro",
    currentTool: "shell",
    status: "tool",
    elapsedSec: 241,
    tokens: 32_410,
    startedAt: "10:12:43",
  },
  {
    id: "t_8gw",
    title: "Audit repo for deprecated API usage",
    user: "dev@acme.io",
    model: "opus-4-7",
    tier: "ultra",
    currentTool: "grep",
    status: "tool",
    elapsedSec: 310,
    tokens: 41_200,
    startedAt: "10:09:14",
  },
];
